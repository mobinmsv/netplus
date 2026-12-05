import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestServer, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import {
  NotificationService,
  type EmailMessage,
  type NotificationTransport,
  type WebhookMessage,
} from "../../apps/api/src/services/notifications.js";

class FakeNotificationTransport implements NotificationTransport {
  readonly emailConfigured = true;
  readonly emails: EmailMessage[] = [];
  readonly webhooks: WebhookMessage[] = [];
  failEmail = false;
  failWebhook = false;

  async sendEmail(message: EmailMessage): Promise<void> {
    if (this.failEmail) throw new Error("SMTP failure: https://user:pass@mail.example.test/hook?token=super-secret");
    this.emails.push(message);
  }

  async sendWebhook(message: WebhookMessage): Promise<void> {
    if (this.failWebhook) throw new Error("webhook failed with status 500");
    this.webhooks.push(message);
  }
}

interface NotificationView {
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
  deliveries: {
    id: string;
    event_code: string;
    channel: string;
    recipient: string;
    status: string;
    error: string;
    is_test: boolean;
  }[];
}

describe("OPS-007 notifications and HOST-011 health thresholds", () => {
  let server: TestServer;
  let admin: TestClient;
  let fake: FakeNotificationTransport;
  let service: NotificationService;
  let adminId: string;
  let hostId: string;
  let appId: string;

  const settingsBase = {
    enabled: true,
    emailEnabled: true,
    emailRecipients: ["oncall@example.test", "noc@example.test"],
    webhookEnabled: true,
    webhookUrl: "http://127.0.0.1:9999/hooks/netplus?token=hook-secret",
    offlineThresholdMinutes: 1,
    cooldownMinutes: 15,
  };

  beforeAll(async () => {
    fake = new FakeNotificationTransport();
    server = await createTestServer({}, {
      notificationTransport: fake,
      notificationStartMonitor: false,
      notificationProduction: false,
    });
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminEmail, server.adminPassword)).status).toBe(200);
    const me = await admin.get<{ user: { id: string } }>("/api/v1/auth/me");
    adminId = me.data.user.id;
    service = new NotificationService(server.db, { NODE_ENV: "test" }, { transport: fake, production: false });
    // The first run establishes the audit cursor so historical events cannot
    // be replayed as fresh alerts after a restart or a fresh install.
    await service.runOnce();

    hostId = randomUUID();
    await server.db.query(
      `INSERT INTO hosts (id, org_id, name, hostname, os, version, status, public_key_pem, maintenance, last_seen_at, connected_at)
       VALUES ($1,$2,$3,$4,'Windows','0.1.0','online','test-public-key',false, now() - interval '10 minutes', now() - interval '10 minutes')`,
      [hostId, server.orgId, "HOST-NOTIFY", "notify.test.local"],
    );
    appId = randomUUID();
    await server.db.query(
      `INSERT INTO applications (id, org_id, name, kind, executable_path, enabled)
       VALUES ($1,$2,'Notify App','application','C:\\Windows\\System32\\notepad.exe',true)`,
      [appId, server.orgId],
    );
  });

  afterAll(async () => {
    await server?.close();
  });

  async function deliveries(eventCode?: string): Promise<NotificationView["deliveries"]> {
    const result = await admin.get<NotificationView>("/api/v1/admin/notifications");
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    return eventCode ? result.data.deliveries.filter((row) => row.event_code === eventCode) : result.data.deliveries;
  }

  it("returns safe defaults and never exposes SMTP or webhook secrets", async () => {
    const result = await admin.get<NotificationView>("/api/v1/admin/notifications");
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    expect(result.data.settings.enabled).toBe(false);
    expect(result.data.settings.emailRecipients).toEqual([]);
    expect(result.data.settings.webhookUrlConfigured).toBe(false);
    expect(result.data.smtp.configured).toBe(true);
    expect(JSON.stringify(result.data)).not.toContain("smtpPassword");
    expect(JSON.stringify(result.data)).not.toContain("password");
    expect(JSON.stringify(result.data)).not.toContain("secret");
  });

  it("validates settings and persists them, but masks the webhook URL in every response", async () => {
    const invalidEmail = await admin.patch("/api/v1/admin/notifications", { emailRecipients: ["not-an-email"] });
    expect(invalidEmail.status).toBe(400);

    const insecure = await admin.patch("/api/v1/admin/notifications", {
      webhookUrl: "http://hooks.example.test/netplus",
    });
    expect(insecure.status).toBe(400);

    const unknown = await admin.patch("/api/v1/admin/notifications", { password: "must-not-be-accepted" });
    expect(unknown.status).toBe(400);

    const saved = await admin.patch<NotificationView>("/api/v1/admin/notifications", settingsBase);
    expect(saved.status, JSON.stringify(saved.data)).toBe(200);
    expect(saved.data.settings).toMatchObject({
      enabled: true,
      emailEnabled: true,
      emailRecipients: ["oncall@example.test", "noc@example.test"],
      webhookEnabled: true,
      webhookUrlConfigured: true,
      offlineThresholdMinutes: 1,
      cooldownMinutes: 15,
    });
    expect(saved.data.settings.webhookUrlPreview).toBe("http://127.0.0.1:9999/…");
    expect(JSON.stringify(saved.data)).not.toContain("hook-secret");

    const stored = await server.db.query<{ value: unknown }>("SELECT value FROM settings WHERE org_id=$1 AND key='notifications'", [server.orgId]);
    expect(stored.rows[0]?.value).toMatchObject({ webhookUrl: settingsBase.webhookUrl });

    const read = await admin.get<NotificationView>("/api/v1/admin/notifications");
    expect(read.status).toBe(200);
    expect(JSON.stringify(read.data)).not.toContain("hook-secret");
    expect(JSON.stringify(read.data)).not.toContain("smtpPassword");
  });

  it("sends a test email through the injected transport and records a sent attempt", async () => {
    fake.emails.length = 0;
    const result = await admin.post<{ ok: boolean; status: string; error?: string }>("/api/v1/admin/notifications/test", { channel: "email" });
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    expect(result.data).toMatchObject({ ok: true, status: "sent" });
    expect(fake.emails).toHaveLength(1);
    expect(fake.emails[0]?.to).toEqual(["oncall@example.test", "noc@example.test"]);
    expect(fake.emails[0]?.subject).toContain("آزمایش");
    const rows = await deliveries("notification.test");
    expect(rows.some((row) => row.channel === "email" && row.status === "sent" && row.is_test)).toBe(true);
  });

  it("sends a test webhook through the injected transport and records a sent attempt", async () => {
    fake.webhooks.length = 0;
    const result = await admin.post<{ ok: boolean; status: string }>("/api/v1/admin/notifications/test", { channel: "webhook" });
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    expect(result.data).toMatchObject({ ok: true, status: "sent" });
    expect(fake.webhooks).toHaveLength(1);
    expect(fake.webhooks[0]?.url).toBe(settingsBase.webhookUrl);
    expect(fake.webhooks[0]?.payload).toMatchObject({ event: "notification.test", eventCode: "notification.test" });
    const rows = await deliveries("notification.test");
    expect(rows.some((row) => row.channel === "webhook" && row.status === "sent" && row.is_test)).toBe(true);
  });

  it("reports failed transport delivery as failed and never as sent", async () => {
    fake.failEmail = true;
    try {
      const result = await admin.post<{ ok: boolean; status: string; error?: string }>("/api/v1/admin/notifications/test", { channel: "email" });
      expect(result.status, JSON.stringify(result.data)).toBe(200);
      expect(result.data.ok).toBe(false);
      expect(result.data.status).toBe("failed");
      const rows = await deliveries("notification.test");
      const failed = rows.filter((row) => row.channel === "email" && row.status === "failed");
      expect(failed.length).toBeGreaterThan(0);
      expect(rows.some((row) => row.channel === "email" && row.status === "sent" && row.error === "SMTP failure")).toBe(false);
      expect(JSON.stringify(rows)).not.toContain("super-secret");
      expect(JSON.stringify(rows)).not.toContain("user:pass");
    } finally {
      fake.failEmail = false;
    }
  });

  it("records disabled channels instead of pretending a delivery happened", async () => {
    const disabled = await admin.patch<NotificationView>("/api/v1/admin/notifications", { emailEnabled: false });
    expect(disabled.status, JSON.stringify(disabled.data)).toBe(200);
    fake.emails.length = 0;
    const result = await admin.post<{ ok: boolean; status: string; error?: string }>("/api/v1/admin/notifications/test", { channel: "email" });
    expect(result.status).toBe(200);
    expect(result.data).toMatchObject({ ok: false, status: "disabled" });
    expect(fake.emails).toHaveLength(0);
    const rows = await deliveries("notification.test");
    expect(rows.some((row) => row.channel === "email" && row.status === "disabled")).toBe(true);
    // Restore the configured channel for the trigger tests below.
    const restored = await admin.patch<NotificationView>("/api/v1/admin/notifications", { emailEnabled: true });
    expect(restored.status).toBe(200);
  });

  it("alerts once when a host exceeds the heartbeat threshold and updates its status", async () => {
    fake.emails.length = 0;
    fake.webhooks.length = 0;
    const first = await service.runOnce();
    expect(first).toBeDefined();
    const host = await server.db.query<{ status: string }>("SELECT status FROM hosts WHERE id=$1", [hostId]);
    expect(host.rows[0]?.status).toBe("offline");
    expect(fake.emails.length).toBe(1);
    expect(fake.emails[0]?.text).toContain("host.offline");
    expect(fake.emails[0]?.text).toContain("HOST-NOTIFY");
    expect(fake.webhooks.length).toBe(1);
    expect(fake.webhooks[0]?.payload).toMatchObject({ event: "host.offline", eventCode: "host.offline" });
    const rows = await deliveries("host.offline");
    expect(rows.filter((row) => row.status === "sent").length).toBeGreaterThanOrEqual(3); // 2 recipients + webhook

    // The same stale host on the next sweep is suppressed by cooldown.
    fake.emails.length = 0;
    fake.webhooks.length = 0;
    await service.runOnce();
    expect(fake.emails).toHaveLength(0);
    expect(fake.webhooks).toHaveLength(0);
  });

  it("emits host.reconnected only from a new connected audit event", async () => {
    fake.emails.length = 0;
    fake.webhooks.length = 0;
    await server.db.query(
      `INSERT INTO audit_events (org_id, category, severity, actor_type, actor_id, actor_label, action)
       VALUES ($1,'audit','info','agent',$2,'HOST-NOTIFY','host.connected')`,
      [server.orgId, hostId],
    );
    await service.runOnce();
    expect(fake.emails).toHaveLength(1);
    expect(fake.emails[0]?.text).toContain("host.reconnected");
    expect(fake.webhooks).toHaveLength(1);
  });

  it("emits a lockout alert when a failed login crosses the lock threshold", async () => {
    fake.emails.length = 0;
    fake.webhooks.length = 0;
    await server.db.query(
      `INSERT INTO audit_events (org_id, category, severity, actor_type, actor_id, actor_label, action, ip, detail)
       VALUES ($1,'security','critical','anonymous',$2,'user@example.test','auth.login_failed','203.0.113.9',$3::jsonb)`,
      [server.orgId, adminId, JSON.stringify({ failedCount: 5, locked: true })],
    );
    await service.runOnce();
    expect(fake.emails).toHaveLength(1);
    expect(fake.emails[0]?.text).toContain("security.login_lockout");
    expect(fake.emails[0]?.text).toContain("user@example.test");
    expect(fake.webhooks).toHaveLength(1);
  });

  it("distinguishes launch failure from an unexpected end of a running session", async () => {
    fake.emails.length = 0;
    fake.webhooks.length = 0;
    const launchedNever = randomUUID();
    const ranThenDied = randomUUID();
    await server.db.query(
      `INSERT INTO sessions (id, org_id, user_id, application_id, host_id, status, jti, pid, client_ip, created_at, connected_at, ended_at, end_reason)
       VALUES ($1,$2,$3,$4,$5,'failed',$6,NULL,'127.0.0.1',now() - interval '3 minutes',NULL,now(),'no_visible_window')`,
      [launchedNever, server.orgId, adminId, appId, hostId, randomUUID()],
    );
    await server.db.query(
      `INSERT INTO sessions (id, org_id, user_id, application_id, host_id, status, jti, pid, client_ip, created_at, connected_at, ended_at, end_reason)
       VALUES ($1,$2,$3,$4,$5,'failed',$6,4242,'127.0.0.1',now() - interval '3 minutes',now() - interval '2 minutes',now(),'process_exit_1')`,
      [ranThenDied, server.orgId, adminId, appId, hostId, randomUUID()],
    );
    await server.db.query(
      `INSERT INTO audit_events (org_id, category, severity, actor_type, actor_id, action, object_type, object_id, detail)
       VALUES ($1,'session','warning','agent',$2,'session.agent_failed','session',$3,$4::jsonb)`,
      [server.orgId, hostId, launchedNever, JSON.stringify({ reason: "no_visible_window" })],
    );
    await server.db.query(
      `INSERT INTO audit_events (org_id, category, severity, actor_type, actor_id, action, object_type, object_id, detail)
       VALUES ($1,'session','warning','agent',$2,'session.agent_failed','session',$3,$4::jsonb)`,
      [server.orgId, hostId, ranThenDied, JSON.stringify({ reason: "process_exit_1" })],
    );
    await service.runOnce();
    expect(fake.emails.filter((message) => message.text.includes("session.launch_failed"))).toHaveLength(1);
    expect(fake.emails.filter((message) => message.text.includes("session.ended_unexpectedly"))).toHaveLength(1);
    expect(fake.emails.some((message) => message.text.includes("Notify App"))).toBe(true);
    expect(fake.webhooks).toHaveLength(2);
  });
});
