import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { recordAudit } from "../lib/audit.js";
import { badRequest } from "../lib/errors.js";
import { loadSmtpConfig, sendSmtpMail, type SmtpConfig, type SmtpMessage } from "./smtp.js";

export { loadSmtpConfig };

/**
 * OPS-007 notification service + HOST-011 configurable heartbeat thresholds.
 *
 * Design decisions:
 * - Channel/trigger configuration lives in the existing `settings` table under
 *   key `notifications`; only the delivery ledger, cooldown claim and audit
 *   cursor are new tables (migration 007).
 * - SMTP credentials come from the environment only. The settings API can
 *   enable email and choose recipients, but can never read or write the SMTP
 *   password.
 * - The webhook URL is a capability URL and may embed a token, so it is never
 *   returned by the API; responses only expose a host-only preview.
 * - The transport is injectable. Tests use a fake and never open a real SMTP
 *   connection or HTTP webhook.
 * - Every dispatch attempt is written before the transport runs (`queued`) and
 *   finalised as `sent`, `failed` or `disabled` from the actual result. A
 *   transport failure is never reported as sent.
 */

export const NOTIFICATION_EVENT_CODES = [
  "host.offline",
  "host.reconnected",
  "security.login_lockout",
  "session.launch_failed",
  "session.ended_unexpectedly",
] as const;

export type NotificationEventCode = (typeof NOTIFICATION_EVENT_CODES)[number];
export type NotificationTestCode = "notification.test";
export type NotificationSeverity = "info" | "warning" | "critical";
export type NotificationChannel = "email" | "webhook";
export type DeliveryStatus = "queued" | "sent" | "failed" | "disabled";

export interface NotificationSettings {
  enabled: boolean;
  emailEnabled: boolean;
  emailRecipients: string[];
  webhookEnabled: boolean;
  webhookUrl: string;
  offlineThresholdMinutes: number;
  cooldownMinutes: number;
}

export function defaultNotificationSettings(): NotificationSettings {
  return {
    enabled: false,
    emailEnabled: false,
    emailRecipients: [],
    webhookEnabled: false,
    webhookUrl: "",
    offlineThresholdMinutes: 5,
    cooldownMinutes: 15,
  };
}

const RECIPIENT_SCHEMA = z.string().trim().min(3).max(254).email();

export const NotificationSettingsSchema = z
  .object({
    enabled: z.boolean(),
    emailEnabled: z.boolean(),
    emailRecipients: z.array(RECIPIENT_SCHEMA).max(20),
    webhookEnabled: z.boolean(),
    webhookUrl: z.string().trim().max(2048),
    offlineThresholdMinutes: z.number().int().min(1).max(1440),
    cooldownMinutes: z.number().int().min(0).max(1440),
  })
  .strict();

export const NotificationSettingsUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    emailRecipients: z.array(RECIPIENT_SCHEMA).max(20).optional(),
    webhookEnabled: z.boolean().optional(),
    webhookUrl: z.string().trim().max(2048).optional(),
    offlineThresholdMinutes: z.number().int().min(1).max(1440).optional(),
    cooldownMinutes: z.number().int().min(0).max(1440).optional(),
  })
  .strict();

export const NotificationTestSchema = z.object({ channel: z.enum(["email", "webhook"]) }).strict();

export interface NotificationEvent {
  code: NotificationEventCode | NotificationTestCode;
  severity: NotificationSeverity;
  occurredAt: Date | string;
  org: { id: string; name: string };
  title: string;
  summary: string;
  host?: { id: string; name: string; hostname: string };
  application?: { id: string; name: string };
  user?: { id: string; email: string };
  session?: { id: string; status: string; reason: string | null };
  detail: Record<string, unknown>;
  dedupeKey: string;
}

export interface EmailMessage extends SmtpMessage {
  html: string;
}

export interface WebhookMessage {
  url: string;
  payload: Record<string, unknown>;
}

export interface NotificationTransport {
  /** False when SMTP_HOST/SMTP_FROM are missing or the credentials are partial. */
  readonly emailConfigured: boolean;
  sendEmail(message: EmailMessage): Promise<void>;
  sendWebhook(message: WebhookMessage): Promise<void>;
}

export interface RenderedNotification {
  subject: string;
  text: string;
  html: string;
  payload: Record<string, unknown>;
}

export interface NotificationDeliveryRow {
  id: string;
  event_code: string;
  severity: NotificationSeverity;
  channel: NotificationChannel;
  recipient: string;
  status: DeliveryStatus;
  is_test: boolean;
  error: string;
  detail: Record<string, unknown>;
  created_at: string;
  completed_at: string | null;
}

export interface NotificationView {
  settings: {
    enabled: boolean;
    emailEnabled: boolean;
    emailRecipients: string[];
    webhookEnabled: boolean;
    webhookUrlConfigured: boolean;
    webhookUrlPreview: string;
    offlineThresholdMinutes: number;
    cooldownMinutes: number;
  };
  channels: {
    email: { enabled: boolean; configured: boolean; recipients: string[] };
    webhook: { enabled: boolean; configured: boolean; urlPreview: string };
  };
  smtp: { configured: boolean };
  deliveries: NotificationDeliveryRow[];
}

export interface TestSendResult {
  ok: boolean;
  status: DeliveryStatus;
  channel: NotificationChannel;
  deliveryIds: string[];
  error?: string;
}

export interface NotificationRunResult {
  auditEvents: number;
  hostOfflineAlerts: number;
  hostStatusUpdates: number;
  interruptedDeliveries: number;
}

const SECRET_KEY_RE = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|credential|session[-_]?key/i;
const URL_RE = /https?:\/\/[^\s"'<>]+/gi;
const URL_CREDENTIALS_RE = /https?:\/\/[^/\s]+@/i;
const MAX_DETAIL_DEPTH = 4;
const MAX_DETAIL_KEYS = 50;
const MAX_DETAIL_ARRAY = 20;
const MAX_DETAIL_STRING = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function redactUrlCredentials(value: string): string {
  if (!URL_RE.test(value)) return value;
  URL_RE.lastIndex = 0;
  return value.replace(URL_RE, (match) => {
    try {
      const url = new URL(match);
      url.username = "";
      url.password = "";
      const secretKeys: string[] = [];
      url.searchParams.forEach((_entry, key) => {
        if (SECRET_KEY_RE.test(key)) secretKeys.push(key);
      });
      for (const key of secretKeys) url.searchParams.set(key, "[redacted]");
      return url.toString();
    } catch {
      return "[url]";
    }
  });
}

function redactTextSecrets(value: string): string {
  return redactUrlCredentials(value)
    .replace(/(password|secret|token|api[-_]?key|authorization|cookie)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]");
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactTextSecrets(value).slice(0, MAX_DETAIL_STRING);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.slice(0, MAX_DETAIL_ARRAY).map((entry) => sanitizeValue(entry, depth + 1));
  }
  if (isRecord(value) && depth < MAX_DETAIL_DEPTH) {
    return sanitizeDetail(value, depth + 1);
  }
  return String(value).slice(0, MAX_DETAIL_STRING);
}

/** Strips secret-shaped keys and URL credentials from audit details. */
export function sanitizeDetail(value: unknown, depth = 0): Record<string, unknown> {
  if (!isRecord(value) || depth > MAX_DETAIL_DEPTH) return {};
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [key, entry] of Object.entries(value)) {
    if (count >= MAX_DETAIL_KEYS) break;
    if (SECRET_KEY_RE.test(key)) continue;
    out[key] = sanitizeValue(entry, depth);
    count++;
  }
  return out;
}

/**
 * Error text persisted in the delivery ledger and shown to an administrator.
 * URLs and secret-shaped assignments are removed rather than passed through:
 * a failed webhook may echo the capability URL in its message.
 */
export function sanitizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const withoutUrls = raw.replace(URL_RE, "[url]");
  return withoutUrls
    .replace(/(password|secret|token|api[-_]?key|authorization|cookie)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/[\r\n\u0000]+/g, " ")
    .trim()
    .slice(0, 300);
}

/** Host-only display form; the path and query are capability material. */
export function redactWebhookUrl(raw: string): string {
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    return `${url.protocol}//${url.host}/…`;
  } catch {
    return "";
  }
}

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0") return true;
  if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) return true;
  if (host.startsWith("::ffff:")) return isPrivateHostname(host.slice("::ffff:".length));
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((part) => part > 255)) return true;
  const [a, b] = octets as [number, number, number, number];
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

export interface WebhookUrlPolicy {
  production: boolean;
  allowPrivate: boolean;
}

export interface WebhookUrlResult {
  ok: boolean;
  url: string;
  reason?: string;
}

/**
 * Accepts an absolute http(s) webhook with no embedded credentials or fragment.
 * HTTPS is mandatory in production. Private/link-local targets are rejected in
 * production unless the operator explicitly opts in; this blocks the common
 * cloud-metadata SSRF target. DNS names are not resolved here, so DNS rebinding
 * remains an operator/network boundary rather than a solved guarantee.
 */
export function validateWebhookUrl(raw: string, policy: WebhookUrlPolicy): WebhookUrlResult {
  const value = raw.trim();
  if (!value) return { ok: false, url: "", reason: "EMPTY" };
  if (value.length > 2048) return { ok: false, url: "", reason: "TOO_LONG" };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, url: "", reason: "INVALID_URL" };
  }
  if (url.username || url.password) return { ok: false, url: "", reason: "CREDENTIALS_NOT_ALLOWED" };
  if (url.hash) return { ok: false, url: "", reason: "FRAGMENT_NOT_ALLOWED" };
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, url: "", reason: "UNSUPPORTED_SCHEME" };
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1" || url.hostname === "[::1]";
  if (url.protocol === "http:" && (policy.production || !loopback)) {
    return { ok: false, url: "", reason: "HTTPS_REQUIRED" };
  }
  if (policy.production && !policy.allowPrivate && isPrivateHostname(url.hostname)) {
    return { ok: false, url: "", reason: "PRIVATE_TARGET_NOT_ALLOWED" };
  }
  return { ok: true, url: url.toString() };
}

const EXPECTED_END_REASONS = new Set([
  "user_requested",
  "user_ended",
  "admin_requested",
  "admin_terminated",
  "access_revoked",
  "session_timeout",
  "idle_timeout",
  "disconnected_timeout",
  "launch_timeout",
  "window_closed",
  "agent_shutdown",
  "server_shutdown",
]);

/** Normal user/system endings must not page an operator. */
export function isExpectedEndReason(reason: string | null | undefined): boolean {
  if (!reason) return false;
  if (reason === "process_exit_0" || reason.startsWith("process_exit_0_")) return true;
  return EXPECTED_END_REASONS.has(reason);
}

/**
 * A session that never received a running status (pid is null) failed to
 * launch. A session with a pid that later died unexpectedly is a different
 * event, even though the gateway stores both as `failed`.
 */
export function classifySessionFailure(input: {
  pid: number | null;
  connectedAt: Date | string | null;
  reason: string | null;
}): "session.launch_failed" | "session.ended_unexpectedly" | null {
  if (isExpectedEndReason(input.reason)) return null;
  if (input.pid === null || input.pid === undefined) return "session.launch_failed";
  return "session.ended_unexpectedly";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function detailLines(detail: Record<string, unknown>): string[] {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(detail)) {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    lines.push(`${key}: ${text}`);
  }
  return lines;
}

/** Deterministic text + HTML + webhook payload. All values are escaped. */
export function renderNotification(event: NotificationEvent): RenderedNotification {
  const occurredAt = iso(event.occurredAt);
  const detail = sanitizeDetail(event.detail);
  const sessionReason = event.session?.reason ? sanitizeError(event.session.reason) : null;
  const context: string[] = [];
  context.push(`کد رخداد: ${event.code}`);
  context.push(`سازمان: ${event.org.name}`);
  if (event.host) context.push(`میزبان: ${event.host.name} (${event.host.hostname})`);
  if (event.application) context.push(`برنامه: ${event.application.name}`);
  if (event.user) context.push(`کاربر: ${event.user.email}`);
  if (event.session) {
    context.push(`نشست: ${event.session.id}`);
    context.push(`وضعیت نشست: ${event.session.status}`);
    if (sessionReason) context.push(`دلیل: ${sessionReason}`);
  }
  context.push(`زمان: ${occurredAt}`);
  const details = detailLines(detail);
  const text = [
    "NetPlus / نت پلاس",
    event.title,
    "",
    event.summary,
    "",
    ...context,
    ...(details.length > 0 ? ["", "جزئیات:", ...details.map((line) => `- ${line}`)] : []),
    "",
    "این پیام به‌صورت خودکار از سامانه‌ی نت پلاس ارسال شده است.",
  ].join("\n");

  const rows = [
    ...context.map((line) => {
      const [label, ...rest] = line.split(":");
      return [label ?? "", rest.join(":").trim()] as [string, string];
    }),
    ...Object.entries(detail).map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)] as [string, string]),
  ];
  const html = [
    '<div dir="rtl" lang="fa" style="font-family:Tahoma,Arial,sans-serif;line-height:1.8;color:#111">',
    `<h2 style="margin:0 0 8px">${escapeHtml(event.title)}</h2>`,
    `<p style="margin:0 0 12px">${escapeHtml(event.summary)}</p>`,
    '<table style="border-collapse:collapse;font-size:13px">',
    ...rows.map(
      ([label, value]) =>
        `<tr><th style="text-align:right;padding:2px 8px;color:#555">${escapeHtml(label)}</th><td style="padding:2px 8px">${escapeHtml(value)}</td></tr>`,
    ),
    "</table>",
    '<p style="margin-top:16px;color:#777;font-size:12px">این پیام به‌صورت خودکار از سامانه‌ی نت پلاس ارسال شده است.</p>',
    "</div>",
  ].join("");

  const payload: Record<string, unknown> = {
    source: "netplus",
    event: event.code,
    eventCode: event.code,
    severity: event.severity,
    occurredAt,
    organization: { id: event.org.id, name: event.org.name },
    host: event.host ?? null,
    application: event.application ?? null,
    user: event.user ?? null,
    session: event.session ? { ...event.session, reason: sessionReason } : null,
    title: event.title,
    summary: event.summary,
    detail,
  };
  return { subject: `[NetPlus] ${event.title}`.slice(0, 200), text, html, payload };
}

function webhookTimeoutMs(env: NodeJS.ProcessEnv): number {
  const value = Number(env.NOTIFICATION_WEBHOOK_TIMEOUT_MS ?? "10000");
  return Number.isInteger(value) && value >= 1000 && value <= 120_000 ? value : 10_000;
}

export class DefaultNotificationTransport implements NotificationTransport {
  readonly emailConfigured: boolean;

  constructor(
    private readonly smtp: SmtpConfig | null,
    private readonly timeoutMs = 10_000,
  ) {
    this.emailConfigured = Boolean(smtp);
  }

  async sendEmail(message: EmailMessage): Promise<void> {
    if (!this.smtp) throw new Error("SMTP is not configured");
    await sendSmtpMail(this.smtp, message);
  }

  async sendWebhook(message: WebhookMessage): Promise<void> {
    // redirect: "error" is intentional. Following a redirect could turn an
    // allowed HTTPS endpoint into an internal/metadata target.
    const response = await fetch(message.url, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": "NetPlus-Notifications/0.1",
        "x-netplus-event": String(message.payload.eventCode ?? message.payload.event ?? "notification"),
      },
      body: JSON.stringify(message.payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      // Do not read/echo the response body: it may reflect the capability URL.
      throw new Error(`webhook failed with status ${response.status}`);
    }
  }
}

interface StoredSettingsRow {
  value: unknown;
}

interface HostRow {
  id: string;
  org_id: string;
  name: string;
  hostname: string;
  status: string;
  maintenance: boolean;
  last_seen_at: Date | null;
  connected_at: Date | null;
  created_at: Date;
  org_name: string;
}

interface AuditRow {
  id: string;
  org_id: string;
  category: string;
  severity: string;
  actor_id: string | null;
  actor_label: string;
  action: string;
  object_type: string | null;
  object_id: string | null;
  ip: string;
  detail: unknown;
  created_at: Date;
}

interface SessionContextRow {
  id: string;
  org_id: string;
  status: string;
  pid: number | null;
  connected_at: Date | null;
  end_reason: string | null;
  application_id: string;
  host_id: string;
  user_id: string;
  application_name: string;
  host_name: string;
  host_hostname: string;
  user_email: string;
}

export interface NotificationServiceConfig {
  NODE_ENV?: string;
}

export interface NotificationServiceOptions {
  transport?: NotificationTransport;
  hub?: { isOnline: (hostId: string) => boolean };
  /** Explicit SMTP settings override the environment (tests/embedded use). */
  smtp?: SmtpConfig | null;
  production?: boolean;
  allowPrivateWebhook?: boolean;
  /** Parsed poll interval; the route plugin owns the actual timer. */
  pollSeconds?: number;
}

const AUDIT_CURSOR_KEY = "audit_cursor";
const SETTINGS_KEY = "notifications";
const DELIVERY_DETAIL_VERSION = 1;

export class NotificationService {
  private readonly transport: NotificationTransport;
  private readonly production: boolean;
  private readonly allowPrivateWebhook: boolean;
  private hub?: { isOnline: (hostId: string) => boolean };
  readonly pollSeconds: number;

  constructor(
    private readonly db: Db,
    private readonly appConfig: NotificationServiceConfig = {},
    options: NotificationServiceOptions = {},
  ) {
    this.production = options.production ?? appConfig.NODE_ENV === "production";
    this.allowPrivateWebhook =
      options.allowPrivateWebhook ??
      (process.env.NOTIFICATION_WEBHOOK_ALLOW_PRIVATE === "true" || process.env.NOTIFICATION_WEBHOOK_ALLOW_PRIVATE === "1");
    const smtp = options.smtp !== undefined ? options.smtp : loadSmtpConfig(process.env);
    this.transport = options.transport ?? new DefaultNotificationTransport(smtp, webhookTimeoutMs(process.env));
    this.hub = options.hub;
    const configuredPoll = Number(process.env.NOTIFICATION_POLL_SECONDS ?? "15");
    this.pollSeconds =
      options.pollSeconds ??
      (Number.isInteger(configuredPoll) && configuredPoll >= 5 && configuredPoll <= 300 ? configuredPoll : 15);
  }

  private parseSettings(value: unknown): NotificationSettings {
    const parsed = NotificationSettingsSchema.safeParse(value);
    if (parsed.success) return { ...parsed.data, emailRecipients: [...parsed.data.emailRecipients] };
    // Never log the raw value: a previously corrupted row could contain a
    // pasted secret. Falling back to disabled channels is fail-safe.
    return defaultNotificationSettings();
  }

  async getSettings(orgId: string): Promise<NotificationSettings> {
    const row = (
      await this.db.query<StoredSettingsRow>("SELECT value FROM settings WHERE org_id=$1 AND key=$2", [orgId, SETTINGS_KEY])
    ).rows[0];
    return row ? this.parseSettings(row.value) : defaultNotificationSettings();
  }

  private validateForSave(settings: NotificationSettings): NotificationSettings {
    const recipients: string[] = [];
    for (const raw of settings.emailRecipients) {
      const email = raw.trim().toLowerCase();
      if (email && !recipients.includes(email)) recipients.push(email);
    }
    if (recipients.length > 20) throw badRequest("حداکثر ۲۰ گیرنده‌ی ایمیل مجاز است");
    if (settings.emailEnabled && recipients.length === 0) {
      throw badRequest("برای فعال‌سازی ایمیل، حداقل یک گیرنده لازم است");
    }
    let webhookUrl = settings.webhookUrl.trim();
    if (webhookUrl) {
      const validated = validateWebhookUrl(webhookUrl, { production: this.production, allowPrivate: this.allowPrivateWebhook });
      if (!validated.ok) {
        throw badRequest("نشانی وبهوک معتبر یا ایمن نیست", { reason: validated.reason });
      }
      webhookUrl = validated.url;
    }
    if (settings.webhookEnabled && !webhookUrl) {
      throw badRequest("برای فعال‌سازی وبهوک، نشانی آن را وارد کنید");
    }
    if (settings.enabled && !settings.emailEnabled && !settings.webhookEnabled) {
      throw badRequest("برای فعال‌سازی اعلان‌ها، حداقل یک کانال را فعال کنید");
    }
    return { ...settings, emailRecipients: recipients, webhookUrl };
  }

  async saveSettings(orgId: string, update: unknown): Promise<NotificationSettings> {
    const parsed = NotificationSettingsUpdateSchema.safeParse(update);
    if (!parsed.success) throw badRequest("تنظیمات اعلان معتبر نیست", parsed.error.issues);
    const current = await this.getSettings(orgId);
    const merged = this.validateForSave({ ...current, ...parsed.data });
    await this.db.query(
      `INSERT INTO settings (org_id, key, value, updated_at)
       VALUES ($1,$2,$3::jsonb,now())
       ON CONFLICT (org_id,key) DO UPDATE SET value=excluded.value, updated_at=now()`,
      [orgId, SETTINGS_KEY, JSON.stringify(merged)],
    );
    return merged;
  }

  private async orgName(orgId: string): Promise<string> {
    const row = (await this.db.query<{ name: string }>("SELECT name FROM organizations WHERE id=$1", [orgId])).rows[0];
    return row?.name ?? orgId;
  }

  async listDeliveries(orgId: string, limit = 25): Promise<NotificationDeliveryRow[]> {
    const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
    const rows = await this.db.query<NotificationDeliveryRow>(
      `SELECT id, event_code, severity, channel, recipient, status, is_test, error, detail, created_at, completed_at
         FROM notification_deliveries
        WHERE org_id=$1
        ORDER BY created_at DESC
        LIMIT $2`,
      [orgId, safeLimit],
    );
    return rows.rows.map((row) => ({
      ...row,
      error: sanitizeError(row.error),
      detail: sanitizeDetail(row.detail),
      recipient: row.channel === "webhook" ? "webhook" : row.recipient,
    }));
  }

  private previewUrl(settings: NotificationSettings): string {
    return redactWebhookUrl(settings.webhookUrl);
  }

  async getView(orgId: string): Promise<NotificationView> {
    const settings = await this.getSettings(orgId);
    const preview = this.previewUrl(settings);
    return {
      settings: {
        enabled: settings.enabled,
        emailEnabled: settings.emailEnabled,
        emailRecipients: [...settings.emailRecipients],
        webhookEnabled: settings.webhookEnabled,
        webhookUrlConfigured: Boolean(settings.webhookUrl),
        webhookUrlPreview: preview,
        offlineThresholdMinutes: settings.offlineThresholdMinutes,
        cooldownMinutes: settings.cooldownMinutes,
      },
      channels: {
        email: {
          enabled: settings.emailEnabled,
          configured: this.transport.emailConfigured,
          recipients: [...settings.emailRecipients],
        },
        webhook: {
          enabled: settings.webhookEnabled,
          configured: Boolean(settings.webhookUrl),
          urlPreview: preview,
        },
      },
      smtp: { configured: this.transport.emailConfigured },
      deliveries: await this.listDeliveries(orgId),
    };
  }

  private async loadSettingsMap(): Promise<Map<string, NotificationSettings>> {
    const rows = await this.db.query<{ org_id: string; value: unknown }>(
      "SELECT org_id, value FROM settings WHERE key=$1",
      [SETTINGS_KEY],
    );
    return new Map(rows.rows.map((row) => [row.org_id, this.parseSettings(row.value)]));
  }

  private async insertQueued(
    orgId: string,
    event: NotificationEvent,
    channel: NotificationChannel,
    recipients: string[],
    isTest: boolean,
  ): Promise<string[]> {
    const ids: string[] = [];
    for (const recipient of recipients) {
      const row = await this.db.query<{ id: string }>(
        `INSERT INTO notification_deliveries
           (org_id, event_code, severity, dedupe_key, channel, recipient, status, is_test, detail)
         VALUES ($1,$2,$3,$4,$5,$6,'queued',$7,$8::jsonb)
         RETURNING id`,
        [
          orgId,
          event.code,
          event.severity,
          event.dedupeKey,
          channel,
          recipient,
          isTest,
          JSON.stringify({
            version: DELIVERY_DETAIL_VERSION,
            eventCode: event.code,
            severity: event.severity,
            isTest,
          }),
        ],
      );
      if (row.rows[0]) ids.push(row.rows[0].id);
    }
    return ids;
  }

  private async finishDeliveries(ids: string[], status: "sent" | "failed", error = ""): Promise<void> {
    if (ids.length === 0) return;
    await this.db.query(
      `UPDATE notification_deliveries
          SET status=$2, error=$3, completed_at=now()
        WHERE id = ANY($1::uuid[])`,
      [ids, status, status === "sent" ? "" : sanitizeError(error)],
    );
  }

  private async recordDisabled(
    orgId: string,
    event: NotificationEvent,
    channel: NotificationChannel,
    recipients: string[],
    reason: string,
    isTest: boolean,
  ): Promise<string[]> {
    const ids: string[] = [];
    for (const recipient of recipients.length > 0 ? recipients : [""]) {
      const row = await this.db.query<{ id: string }>(
        `INSERT INTO notification_deliveries
           (org_id, event_code, severity, dedupe_key, channel, recipient, status, is_test, error, detail, completed_at)
         VALUES ($1,$2,$3,$4,$5,$6,'disabled',$7,$8,$9::jsonb,now())
         RETURNING id`,
        [
          orgId,
          event.code,
          event.severity,
          event.dedupeKey,
          channel,
          channel === "webhook" ? "webhook" : recipient,
          isTest,
          reason.slice(0, 200),
          JSON.stringify({ version: DELIVERY_DETAIL_VERSION, eventCode: event.code, reason, isTest }),
        ],
      );
      if (row.rows[0]) ids.push(row.rows[0].id);
    }
    return ids;
  }

  private async dispatchEmail(
    orgId: string,
    event: NotificationEvent,
    rendered: RenderedNotification,
    settings: NotificationSettings,
    isTest: boolean,
  ): Promise<void> {
    if (!settings.emailEnabled) {
      await this.recordDisabled(orgId, event, "email", settings.emailRecipients, "EMAIL_DISABLED", isTest);
      return;
    }
    if (!this.transport.emailConfigured) {
      await this.recordDisabled(orgId, event, "email", settings.emailRecipients, "SMTP_NOT_CONFIGURED", isTest);
      return;
    }
    if (settings.emailRecipients.length === 0) {
      await this.recordDisabled(orgId, event, "email", [], "NO_RECIPIENTS", isTest);
      return;
    }
    const ids = await this.insertQueued(orgId, event, "email", settings.emailRecipients, isTest);
    try {
      await this.transport.sendEmail({
        to: [...settings.emailRecipients],
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
      await this.finishDeliveries(ids, "sent");
    } catch (error) {
      await this.finishDeliveries(ids, "failed", sanitizeError(error));
    }
  }

  private async dispatchWebhook(
    orgId: string,
    event: NotificationEvent,
    rendered: RenderedNotification,
    settings: NotificationSettings,
    isTest: boolean,
  ): Promise<void> {
    if (!settings.webhookEnabled) {
      await this.recordDisabled(orgId, event, "webhook", ["webhook"], "WEBHOOK_DISABLED", isTest);
      return;
    }
    if (!settings.webhookUrl) {
      await this.recordDisabled(orgId, event, "webhook", ["webhook"], "WEBHOOK_NOT_CONFIGURED", isTest);
      return;
    }
    const ids = await this.insertQueued(orgId, event, "webhook", ["webhook"], isTest);
    try {
      await this.transport.sendWebhook({ url: settings.webhookUrl, payload: rendered.payload });
      await this.finishDeliveries(ids, "sent");
    } catch (error) {
      await this.finishDeliveries(ids, "failed", sanitizeError(error));
    }
  }

  private async claimDispatch(
    orgId: string,
    eventCode: string,
    dedupeKey: string,
    cooldownMinutes: number,
  ): Promise<boolean> {
    if (cooldownMinutes <= 0) {
      await this.db.query(
        `INSERT INTO notification_dedupe (org_id, event_code, dedupe_key, last_dispatched_at)
         VALUES ($1,$2,$3,now())
         ON CONFLICT (org_id,event_code,dedupe_key) DO UPDATE SET last_dispatched_at=now()`,
        [orgId, eventCode, dedupeKey],
      );
      return true;
    }
    const claimed = await this.db.query(
      `INSERT INTO notification_dedupe (org_id, event_code, dedupe_key, last_dispatched_at)
       VALUES ($1,$2,$3,now())
       ON CONFLICT (org_id,event_code,dedupe_key)
       DO UPDATE SET last_dispatched_at=now()
       WHERE notification_dedupe.last_dispatched_at < now() - ($4::int * interval '1 minute')
       RETURNING 1`,
      [orgId, eventCode, dedupeKey, cooldownMinutes],
    );
    return (claimed.rowCount ?? 0) > 0;
  }

  private async dispatchEvent(event: NotificationEvent, settings: NotificationSettings): Promise<boolean> {
    if (!settings.enabled) return false;
    if (!(await this.claimDispatch(event.org.id, event.code, event.dedupeKey, settings.cooldownMinutes))) return false;
    const rendered = renderNotification(event);
    // Channels are independent: an SMTP outage must not suppress a webhook.
    await Promise.all([
      this.dispatchEmail(event.org.id, event, rendered, settings, false),
      this.dispatchWebhook(event.org.id, event, rendered, settings, false),
    ]);
    return true;
  }

  async testSend(orgId: string, channel: NotificationChannel): Promise<TestSendResult> {
    const settings = await this.getSettings(orgId);
    const org = await this.orgName(orgId);
    const event: NotificationEvent = {
      code: "notification.test",
      severity: "info",
      occurredAt: new Date(),
      org: { id: orgId, name: org },
      title: "آزمایش اعلان NetPlus",
      summary: "این یک پیام آزمایشی است و از بخش تنظیمات اعلان‌ها ارسال شده است.",
      detail: { channel, test: true },
      dedupeKey: `test:${randomUUID()}`,
    };
    const rendered = renderNotification(event);
    if (channel === "email") {
      if (!settings.emailEnabled) {
        const ids = await this.recordDisabled(orgId, event, "email", settings.emailRecipients, "EMAIL_DISABLED", true);
        return { ok: false, status: "disabled", channel, deliveryIds: ids, error: "EMAIL_DISABLED" };
      }
      if (!this.transport.emailConfigured) {
        const ids = await this.recordDisabled(orgId, event, "email", settings.emailRecipients, "SMTP_NOT_CONFIGURED", true);
        return { ok: false, status: "disabled", channel, deliveryIds: ids, error: "SMTP_NOT_CONFIGURED" };
      }
      if (settings.emailRecipients.length === 0) {
        const ids = await this.recordDisabled(orgId, event, "email", [], "NO_RECIPIENTS", true);
        return { ok: false, status: "disabled", channel, deliveryIds: ids, error: "NO_RECIPIENTS" };
      }
      const ids = await this.insertQueued(orgId, event, "email", settings.emailRecipients, true);
      try {
        await this.transport.sendEmail({
          to: [...settings.emailRecipients],
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
        });
        await this.finishDeliveries(ids, "sent");
        return { ok: true, status: "sent", channel, deliveryIds: ids };
      } catch (error) {
        const message = sanitizeError(error);
        await this.finishDeliveries(ids, "failed", message);
        return { ok: false, status: "failed", channel, deliveryIds: ids, error: message };
      }
    }
    if (!settings.webhookEnabled) {
      const ids = await this.recordDisabled(orgId, event, "webhook", ["webhook"], "WEBHOOK_DISABLED", true);
      return { ok: false, status: "disabled", channel, deliveryIds: ids, error: "WEBHOOK_DISABLED" };
    }
    if (!settings.webhookUrl) {
      const ids = await this.recordDisabled(orgId, event, "webhook", ["webhook"], "WEBHOOK_NOT_CONFIGURED", true);
      return { ok: false, status: "disabled", channel, deliveryIds: ids, error: "WEBHOOK_NOT_CONFIGURED" };
    }
    const ids = await this.insertQueued(orgId, event, "webhook", ["webhook"], true);
    try {
      await this.transport.sendWebhook({ url: settings.webhookUrl, payload: rendered.payload });
      await this.finishDeliveries(ids, "sent");
      return { ok: true, status: "sent", channel, deliveryIds: ids };
    } catch (error) {
      const message = sanitizeError(error);
      await this.finishDeliveries(ids, "failed", message);
      return { ok: false, status: "failed", channel, deliveryIds: ids, error: message };
    }
  }

  private async hostEvent(
    host: HostRow,
    code: "host.offline" | "host.reconnected",
    occurredAt: Date,
    detail: Record<string, unknown>,
  ): Promise<NotificationEvent> {
    return {
      code,
      severity: code === "host.offline" ? "critical" : "info",
      occurredAt,
      org: { id: host.org_id, name: host.org_name },
      title:
        code === "host.offline"
          ? `میزبان ${host.name} آفلاین شد`
          : `میزبان ${host.name} دوباره متصل شد`,
      summary:
        code === "host.offline"
          ? "ضربان این میزبان از آستانه‌ی تعیین‌شده بیشتر قطع بوده است."
          : "اتصال عامل این میزبان دوباره برقرار شد.",
      host: { id: host.id, name: host.name, hostname: host.hostname },
      detail,
      dedupeKey: `host:${host.id}`,
    };
  }

  /** Configurable offline threshold; updates status even when alerts are off. */
  private async checkHostHealth(settingsMap: Map<string, NotificationSettings>): Promise<{ alerts: number; updates: number }> {
    const rows = await this.db.query<HostRow>(
      `SELECT h.id, h.org_id, h.name, h.hostname, h.status, h.maintenance,
              h.last_seen_at, h.connected_at, h.created_at, o.name AS org_name
         FROM hosts h JOIN organizations o ON o.id=h.org_id
        WHERE h.maintenance=false AND h.status <> 'maintenance'
        LIMIT 1000`,
    );
    const now = Date.now();
    let alerts = 0;
    let updates = 0;
    for (const host of rows.rows) {
      if (this.hubIsOnline(host.id)) continue;
      const settings = settingsMap.get(host.org_id) ?? defaultNotificationSettings();
      const lastSeen = host.last_seen_at ?? host.connected_at ?? host.created_at;
      const ageMs = now - new Date(lastSeen).getTime();
      if (!Number.isFinite(ageMs) || ageMs < settings.offlineThresholdMinutes * 60_000) continue;
      if (host.status === "online") {
        const updated = await this.db.query("UPDATE hosts SET status='offline' WHERE id=$1 AND status='online'", [host.id]);
        if ((updated.rowCount ?? 0) > 0) {
          updates++;
          await recordAudit(this.db, {
            orgId: host.org_id,
            category: "audit",
            severity: "warning",
            actorType: "system",
            action: "host.offline_threshold_exceeded",
            objectType: "host",
            objectId: host.id,
            detail: { thresholdMinutes: settings.offlineThresholdMinutes, lastSeenAt: new Date(lastSeen).toISOString() },
          }).catch(() => undefined);
        }
      }
      if (!settings.enabled) continue;
      const event = await this.hostEvent(host, "host.offline", new Date(), {
        thresholdMinutes: settings.offlineThresholdMinutes,
        lastSeenAt: new Date(lastSeen).toISOString(),
      });
      if (await this.dispatchEvent(event, settings)) alerts++;
    }
    return { alerts, updates };
  }

  private hubIsOnline(hostId: string): boolean {
    const hub = this.hub;
    return Boolean(hub?.isOnline(hostId));
  }

  /** Route/test wiring attaches the live hub; the service remains testable without it. */
  attachHub(hub: { isOnline: (hostId: string) => boolean }): void {
    this.hub = hub;
  }

  private async processAuditEvents(): Promise<number> {
    const state = await this.db.query<{ value: string }>(
      "SELECT value::text AS value FROM notification_state WHERE key=$1",
      [AUDIT_CURSOR_KEY],
    );
    if (!state.rows[0]) {
      const max = await this.db.query<{ max: string }>("SELECT coalesce(max(id),0)::text AS max FROM audit_events");
      await this.db.query(
        `INSERT INTO notification_state (key, value) VALUES ($1,$2)
         ON CONFLICT (key) DO NOTHING`,
        [AUDIT_CURSOR_KEY, max.rows[0]?.max ?? "0"],
      );
      return 0;
    }
    const cursor = state.rows[0].value;
    const events = await this.db.query<AuditRow>(
      `SELECT id::text AS id, org_id, category, severity, actor_id, actor_label, action,
              object_type, object_id, ip, detail, created_at
         FROM audit_events
        WHERE id > $1::bigint
        ORDER BY id ASC
        LIMIT 200`,
      [cursor],
    );
    if (events.rows.length === 0) return 0;
    let processed = 0;
    for (const audit of events.rows) {
      try {
        await this.handleAuditEvent(audit);
        processed++;
      } catch {
        // At-most-once: a malformed event must not block every later event.
        // The delivery ledger never claims a send that did not happen.
        processed++;
      }
    }
    const last = events.rows[events.rows.length - 1];
    if (last) {
      await this.db.query("UPDATE notification_state SET value=$2, updated_at=now() WHERE key=$1", [AUDIT_CURSOR_KEY, last.id]);
    }
    return processed;
  }

  private async handleAuditEvent(audit: AuditRow): Promise<void> {
    const settings = await this.getSettings(audit.org_id);
    if (!settings.enabled) return;
    const detail = isRecord(audit.detail) ? audit.detail : {};
    if (audit.action === "host.connected" && audit.actor_id) {
      const host = await this.hostRow(audit.actor_id);
      if (!host) return;
      const event = await this.hostEvent(host, "host.reconnected", audit.created_at, {
        connectedAt: audit.created_at.toISOString(),
      });
      await this.dispatchEvent(event, settings);
      return;
    }
    if ((audit.action === "auth.login_failed" || audit.action === "auth.mfa_failed") && detail.locked === true) {
      const org = await this.orgName(audit.org_id);
      const failedCount = typeof detail.failedCount === "number" ? detail.failedCount : null;
      const event: NotificationEvent = {
        code: "security.login_lockout",
        severity: "critical",
        occurredAt: audit.created_at,
        org: { id: audit.org_id, name: org },
        title: `قفل حساب کاربری ${audit.actor_label || "ناشناس"}`,
        summary: "حساب کاربری پس از تلاش‌های ناموفق مکرر موقتاً قفل شد.",
        user: { id: audit.actor_id ?? "", email: audit.actor_label },
        detail: sanitizeDetail({
          failedCount,
          method: audit.action === "auth.mfa_failed" ? "mfa" : "password",
          ip: audit.ip,
        }),
        dedupeKey: `user:${audit.actor_id ?? audit.actor_label}:lockout`,
      };
      await this.dispatchEvent(event, settings);
      return;
    }
    if (audit.action === "session.agent_failed" && audit.object_id) {
      await this.sessionFailureEvent(audit, settings, "session.agent_failed");
      return;
    }
    if (audit.action === "session.terminated" && audit.object_id && detail.reason === "launch_timeout") {
      await this.sessionFailureEvent(audit, settings, "launch_timeout");
    }
  }

  private async hostRow(hostId: string): Promise<HostRow | null> {
    const row = (
      await this.db.query<HostRow>(
        `SELECT h.id, h.org_id, h.name, h.hostname, h.status, h.maintenance,
                h.last_seen_at, h.connected_at, h.created_at, o.name AS org_name
           FROM hosts h JOIN organizations o ON o.id=h.org_id WHERE h.id=$1`,
        [hostId],
      )
    ).rows[0];
    return row ?? null;
  }

  private async sessionFailureEvent(
    audit: AuditRow,
    settings: NotificationSettings,
    fallbackReason: string,
  ): Promise<void> {
    if (!audit.object_id) return;
    const session = (
      await this.db.query<SessionContextRow>(
        `SELECT s.id, s.org_id, s.status, s.pid, s.connected_at, s.end_reason,
                s.application_id, s.host_id, s.user_id,
                a.name AS application_name, h.name AS host_name, h.hostname AS host_hostname,
                u.email AS user_email
           FROM sessions s
           JOIN applications a ON a.id=s.application_id
           JOIN hosts h ON h.id=s.host_id
           JOIN users u ON u.id=s.user_id
          WHERE s.id=$1`,
        [audit.object_id],
      )
    ).rows[0];
    if (!session) return;
    const detail = isRecord(audit.detail) ? audit.detail : {};
    const reason =
      session.end_reason ??
      (typeof detail.reason === "string" ? detail.reason : fallbackReason);
    const code =
      fallbackReason === "launch_timeout"
        ? "session.launch_failed"
        : classifySessionFailure({ pid: session.pid, connectedAt: session.connected_at, reason });
    if (!code) return;
    const org = await this.orgName(session.org_id);
    const event: NotificationEvent = {
      code,
      severity: "warning",
      occurredAt: audit.created_at,
      org: { id: session.org_id, name: org },
      title:
        code === "session.launch_failed"
          ? `راه‌اندازی ${session.application_name} روی ${session.host_name} ناموفق بود`
          : `نشست ${session.application_name} به‌طور غیرمنتظره پایان یافت`,
      summary:
        code === "session.launch_failed"
          ? "برنامه پیش از رسیدن به وضعیت در حال اجرا متوقف شد."
          : "نشستی که در حال اجرا بود بدون درخواست کاربر یا مدیر پایان یافت.",
      host: { id: session.host_id, name: session.host_name, hostname: session.host_hostname },
      application: { id: session.application_id, name: session.application_name },
      user: { id: session.user_id, email: session.user_email },
      session: { id: session.id, status: session.status, reason },
      detail: sanitizeDetail({ reason, pid: session.pid }),
      dedupeKey: `session:${session.id}`,
    };
    await this.dispatchEvent(event, settings);
  }

  async runOnce(): Promise<NotificationRunResult> {
    const interrupted = await this.db.query(
      `UPDATE notification_deliveries
          SET status='failed', error='interrupted before completion', completed_at=now()
        WHERE status='queued' AND created_at < now() - interval '10 minutes'`,
    );
    const settingsMap = await this.loadSettingsMap();
    const auditEvents = await this.processAuditEvents();
    const health = await this.checkHostHealth(settingsMap);
    return {
      auditEvents,
      hostOfflineAlerts: health.alerts,
      hostStatusUpdates: health.updates,
      interruptedDeliveries: interrupted.rowCount ?? 0,
    };
  }
}
