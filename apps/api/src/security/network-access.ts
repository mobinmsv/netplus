import type { FastifyRequest } from "fastify";
import type { Db } from "../db/index.js";
import type { AppConfig } from "../config.js";
import { ApiError, badRequest } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { sha256Hex } from "../lib/crypto.js";
import {
  normalizeCidrValues,
  parseIp,
  resolveClientAddress,
  type ClientAddress,
} from "../lib/ip.js";
import {
  COUNTRY_POLICIES,
  DEFAULT_NETWORK_POLICY,
  evaluateNetworkPolicy,
  NETWORK_MODES,
  type CountryPolicy,
  type NetworkMode,
  type NetworkPolicyDecision,
  type NetworkPolicySettings,
} from "./policy.js";
import type { GeoIpResolver, GeoResolverStatus } from "./geo.js";
import { findActiveDenial } from "./denylist.js";

export interface NetworkPolicyRecord extends NetworkPolicySettings {
  updatedAt: Date | null;
  updatedBy: string | null;
}

export interface NetworkPolicyUpdate {
  mode: NetworkMode;
  cidrs: string[];
  countryPolicy: CountryPolicy;
  countryCodes: string[];
}

export interface NetworkPolicySaveInput extends NetworkPolicyUpdate {
  confirmLockout: boolean;
  requestIp: string;
  userAgent: string;
  actor: { id: string; label: string };
}

export interface NetworkPolicyView {
  settings: NetworkPolicyRecord;
  resolver: GeoResolverStatus;
  warnings: string[];
  enforcement: {
    requestIp: string;
    requestSource: ClientAddress["source"];
    loopbackBypass: boolean;
    trustedProxyCount: number;
    allowed: boolean;
    reason: string;
  };
}

interface SettingsRow {
  mode: NetworkMode;
  cidrs: string[];
  country_policy: CountryPolicy;
  country_codes: string[];
  updated_at: Date;
  updated_by: string | null;
}

const PERSIAN_DENIED = "دسترسی از این شبکه مجاز نیست؛ با مدیر امنیت تماس بگیرید.";
const PERSIAN_LOCKOUT = "این سیاست دسترسی نشانی شبکه‌ی فعلی شما را قطع می‌کند؛ برای ذخیره، تأیید صریح لازم است.";

function safeArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function normalizeCountryCodes(values: readonly string[]): { codes: string[]; invalid: string[] } {
  const codes: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of values.slice(0, 250)) {
    const code = raw.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) {
      invalid.push(raw);
      continue;
    }
    if (!seen.has(code)) {
      seen.add(code);
      codes.push(code);
    }
  }
  if (values.length > 250) invalid.push("more than 250 country codes");
  return { codes, invalid };
}

function requestPath(req: FastifyRequest): string {
  return (req.url.split("?")[0] ?? req.url).slice(0, 500);
}

function requestAction(req: FastifyRequest): string {
  const path = requestPath(req);
  if (req.method === "POST" && path === "/api/v1/auth/login") return "auth.login";
  if (req.method === "POST" && path === "/api/v1/auth/webauthn/login/options") return "auth.webauthn_login";
  if (req.method === "POST" && path === "/api/v1/auth/webauthn/login/verify") return "auth.webauthn_login";
  if (req.method === "POST" && path === "/api/v1/auth/devices/assert") return "auth.device_assert";
  if (req.method === "GET" && path === "/api/v1/auth/oidc/callback") return "auth.oidc_callback";
  if (req.method === "POST" && /^\/api\/v1\/portal\/applications\/[^/]+\/launch$/.test(path)) return "session.launch";
  if (req.method === "POST" && /^\/api\/v1\/portal\/sessions\/[^/]+\/reconnect$/.test(path)) return "session.reconnect";
  return "api.request";
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Server-side network access enforcement for SEC-002/SEC-003. Policies are
 * organization-scoped, cached briefly, and evaluated against the resolved TCP
 * peer (or a validated X-Forwarded-For chain). Every denial writes an audit
 * event with the address and the machine-readable policy reason.
 */
export class NetworkAccessService {
  private readonly cache = new Map<string, { value: NetworkPolicySettings; expiresAt: number }>();

  constructor(
    private readonly db: Db,
    private readonly config: Pick<
      AppConfig,
      "trustedProxies" | "accessControlLoopbackBypass" | "accessControlCacheMs"
    >,
    private readonly resolver: GeoIpResolver,
  ) {}

  resolveRequestAddress(req: FastifyRequest): ClientAddress {
    const header = req.headers["x-forwarded-for"];
    const forwardedFor = Array.isArray(header) ? header.join(",") : header;
    return resolveClientAddress({
      socketAddress: req.socket.remoteAddress,
      forwardedFor,
      trustedProxies: this.config.trustedProxies,
    });
  }

  async getSettings(orgId: string): Promise<NetworkPolicySettings> {
    const cached = this.cache.get(orgId);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const row = (
      await this.db.query<Pick<SettingsRow, "mode" | "cidrs" | "country_policy" | "country_codes">>(
        `SELECT mode, cidrs, country_policy, country_codes
           FROM security_access_settings
          WHERE org_id=$1`,
        [orgId],
      )
    ).rows[0];
    const value: NetworkPolicySettings = row
      ? {
          mode: NETWORK_MODES.includes(row.mode) ? row.mode : "disabled",
          cidrs: safeArray(row.cidrs),
          countryPolicy: COUNTRY_POLICIES.includes(row.country_policy) ? row.country_policy : "disabled",
          countryCodes: safeArray(row.country_codes),
        }
      : { ...DEFAULT_NETWORK_POLICY };
    this.cache.set(orgId, { value, expiresAt: Date.now() + this.config.accessControlCacheMs });
    return value;
  }

  invalidate(orgId: string): void {
    this.cache.delete(orgId);
  }

  private async getRecord(orgId: string): Promise<NetworkPolicyRecord> {
    const row = (
      await this.db.query<SettingsRow>(
        `SELECT mode, cidrs, country_policy, country_codes, updated_at, updated_by
           FROM security_access_settings
          WHERE org_id=$1`,
        [orgId],
      )
    ).rows[0];
    if (!row) {
      return { ...DEFAULT_NETWORK_POLICY, updatedAt: null, updatedBy: null };
    }
    return {
      mode: NETWORK_MODES.includes(row.mode) ? row.mode : "disabled",
      cidrs: safeArray(row.cidrs),
      countryPolicy: COUNTRY_POLICIES.includes(row.country_policy) ? row.country_policy : "disabled",
      countryCodes: safeArray(row.country_codes),
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
    };
  }

  private warnings(settings: NetworkPolicySettings): string[] {
    const resolver = this.resolver.status();
    const warnings: string[] = [];
    const normalizedCidrs = normalizeCidrValues(settings.cidrs);
    const countries = normalizeCountryCodes(settings.countryCodes);
    if (settings.mode !== "disabled" && normalizedCidrs.invalid.length > 0) {
      warnings.push("فهرست CIDR ذخیره‌شده نامعتبر است؛ تا اصلاح آن، همه‌ی درخواست‌ها رد می‌شوند.");
    }
    if (settings.countryPolicy !== "disabled" && countries.invalid.length > 0) {
      warnings.push("فهرست کد کشور ذخیره‌شده نامعتبر است؛ تا اصلاح آن، همه‌ی درخواست‌ها رد می‌شوند.");
    }
    if (settings.mode === "allowlist" && settings.cidrs.length === 0) {
      warnings.push("فهرست مجاز خالی است؛ همه‌ی درخواست‌ها به‌جز مسیر bootstrap لوپ‌بک (در صورت فعال بودن) رد می‌شوند.");
    }
    if (settings.countryPolicy !== "disabled" && !resolver.available) {
      warnings.push(
        "سیاست جغرافیایی فعال است اما پایگاه GeoIP در دسترس نیست؛ همه‌ی درخواست‌ها به‌صورت بسته (fail-closed) رد می‌شوند. یک فایل MaxMind MMDB دارای مجوز و بسته‌ی اختیاری maxmind لازم است؛ هیچ داده‌ی جغرافیایی ساختگی همراه محصول نیست.",
      );
    }
    if (settings.countryPolicy === "allow" && settings.countryCodes.length === 0) {
      warnings.push("فهرست کشورهای مجاز خالی است؛ همه‌ی درخواست‌ها رد می‌شوند.");
    }
    return warnings;
  }

  evaluate(
    settings: NetworkPolicySettings,
    ip: string,
  ): { decision: NetworkPolicyDecision; loopbackBypass: boolean } {
    return {
      decision: evaluateNetworkPolicy({
        settings,
        ip,
        resolver: this.resolver,
        loopbackBypass: this.config.accessControlLoopbackBypass,
      }),
      loopbackBypass: this.config.accessControlLoopbackBypass,
    };
  }

  async view(orgId: string, req: FastifyRequest): Promise<NetworkPolicyView> {
    const address = this.resolveRequestAddress(req);
    const settings = await this.getRecord(orgId);
    const { decision } = this.evaluate(settings, address.ip);
    return {
      settings,
      resolver: this.resolver.status(),
      warnings: this.warnings(settings),
      enforcement: {
        requestIp: address.ip,
        requestSource: address.source,
        loopbackBypass: this.config.accessControlLoopbackBypass,
        trustedProxyCount: this.config.trustedProxies.length,
        allowed: decision.allowed,
        reason: decision.reason,
      },
    };
  }

  async test(
    orgId: string,
    req: FastifyRequest,
    requestedIp?: string,
  ): Promise<{
    ip: string;
    allowed: boolean;
    reason: string;
    country: string | null;
    matchedCidr: string | null;
    loopbackBypassApplied: boolean;
    resolver: GeoResolverStatus;
    warnings: string[];
  }> {
    const settings = await this.getRecord(orgId);
    const address = this.resolveRequestAddress(req);
    const raw = requestedIp?.trim() || address.ip;
    const parsed = parseIp(raw);
    if (!parsed) throw badRequest("نشانی IP معتبر نیست");
    const { decision } = this.evaluate(settings, parsed.normalized);
    return {
      ip: parsed.normalized,
      allowed: decision.allowed,
      reason: decision.reason,
      country: decision.country,
      matchedCidr: decision.matchedCidr,
      loopbackBypassApplied: decision.loopbackBypassApplied,
      resolver: decision.resolver,
      warnings: this.warnings(settings),
    };
  }

  async save(orgId: string, input: NetworkPolicySaveInput): Promise<{
    settings: NetworkPolicyRecord;
    lockoutWarning: boolean;
    reason: string;
  }> {
    const normalizedCidrs = normalizeCidrValues(input.cidrs);
    if (normalizedCidrs.invalid.length > 0) {
      throw badRequest("فهرست CIDR معتبر نیست", { invalidCidrs: normalizedCidrs.invalid });
    }
    const normalizedCountries = normalizeCountryCodes(input.countryCodes);
    if (normalizedCountries.invalid.length > 0) {
      throw badRequest("فهرست کد کشور معتبر نیست", { invalidCountryCodes: normalizedCountries.invalid });
    }

    const next: NetworkPolicySettings = {
      mode: input.mode,
      cidrs: normalizedCidrs.normalized,
      countryPolicy: input.countryPolicy,
      countryCodes: normalizedCountries.codes,
    };
    const previous = await this.getRecord(orgId);
    const { decision } = this.evaluate(next, input.requestIp);

    if (!decision.allowed && !input.confirmLockout) {
      await recordAudit(this.db, {
        orgId,
        category: "security",
        severity: "warning",
        actorType: "user",
        actorId: input.actor.id,
        actorLabel: input.actor.label,
        action: "security.network_policy_lockout_blocked",
        objectType: "network_policy",
        objectId: orgId,
        ip: input.requestIp,
        userAgent: input.userAgent,
        detail: { reason: decision.reason, requested: next },
      }).catch(() => undefined);
      throw new ApiError(409, "ACCESS_POLICY_LOCKOUT", PERSIAN_LOCKOUT, {
        ip: input.requestIp,
        reason: decision.reason,
      });
    }

    await this.db.query(
      `INSERT INTO security_access_settings (org_id, mode, cidrs, country_policy, country_codes, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,now())
       ON CONFLICT (org_id) DO UPDATE SET
         mode=excluded.mode,
         cidrs=excluded.cidrs,
         country_policy=excluded.country_policy,
         country_codes=excluded.country_codes,
         updated_by=excluded.updated_by,
         updated_at=now()`,
      [orgId, next.mode, next.cidrs, next.countryPolicy, next.countryCodes, input.actor.id],
    );
    this.invalidate(orgId);

    await recordAudit(this.db, {
      orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: input.actor.id,
      actorLabel: input.actor.label,
      action: "security.network_policy_updated",
      objectType: "network_policy",
      objectId: orgId,
      ip: input.requestIp,
      userAgent: input.userAgent,
      detail: {
        previous: {
          mode: previous.mode,
          cidrs: previous.cidrs,
          countryPolicy: previous.countryPolicy,
          countryCodes: previous.countryCodes,
        },
        next,
        confirmLockout: input.confirmLockout,
        resolver: this.resolver.status(),
        lockoutWarning: !decision.allowed,
      },
    }).catch(() => undefined);

    const saved = await this.getRecord(orgId);
    return { settings: saved, lockoutWarning: !decision.allowed, reason: decision.reason };
  }

  private async auditDenial(args: {
    req: FastifyRequest;
    orgId: string;
    actor: { id: string; label: string } | null;
    address: ClientAddress;
    decision: NetworkPolicyDecision;
    settings: NetworkPolicySettings;
  }): Promise<void> {
    const { req, orgId, actor, address, decision, settings } = args;
    try {
      await recordAudit(this.db, {
        orgId,
        category: "security",
        severity: "warning",
        actorType: actor ? "user" : "anonymous",
        actorId: actor?.id ?? null,
        actorLabel: actor?.label ?? "",
        action: "security.network_denied",
        objectType: "network_policy",
        objectId: orgId,
        ip: address.ip,
        userAgent: String(req.headers["user-agent"] ?? "").slice(0, 500),
        detail: {
          path: requestPath(req),
          method: req.method,
          action: requestAction(req),
          reason: decision.reason,
          policyMode: settings.mode,
          cidrCount: settings.cidrs.length,
          countryPolicy: settings.countryPolicy,
          countryCodeCount: settings.countryCodes.length,
          matchedCidr: decision.matchedCidr,
          country: decision.country,
          resolver: decision.resolver,
          invalidEntries: decision.invalidEntries,
          socketIp: req.socket.remoteAddress ?? "",
          addressSource: address.source,
          forwardedChain: address.chain ?? [],
          addressError: address.error ?? null,
        },
      });
    } catch (error) {
      req.log.error({ err: error }, "failed to record network access denial");
    }
  }

  private async userForIdentifier(identifier: string): Promise<{ id: string; orgId: string; username: string } | null> {
    const row = (
      await this.db.query<{ id: string; org_id: string; username: string }>(
        `SELECT id, org_id, username FROM users
          WHERE lower(username)=lower($1)
          ORDER BY created_at ASC LIMIT 1`,
        [identifier],
      )
    ).rows[0];
    return row ? { id: row.id, orgId: row.org_id, username: row.username } : null;
  }

  /**
   * Fastify preHandler. It must be registered after the auth-context hook and
   * before the routes so that req.auth is available. Session-creating auth
   * endpoints are resolved from their own server-side state because no
   * authenticated context exists yet; unknown identifiers fall through to the
   * normal generic credential failure.
   */
  readonly guard = async (req: FastifyRequest): Promise<void> => {
    const path = requestPath(req);
    if (!path.startsWith("/api/") && !path.startsWith("/ws/")) return;
    if (req.method === "OPTIONS") return;

    let orgId: string | null = null;
    let actor: { id: string; label: string } | null = null;

    if (req.method === "POST" && path === "/api/v1/auth/login") {
      const body = req.body as { identifier?: unknown } | null | undefined;
      if (typeof body?.identifier !== "string" || !body.identifier.trim()) return;
      const user = await this.userForIdentifier(body.identifier.trim());
      if (!user) return;
      orgId = user.orgId;
      actor = { id: user.id, label: user.username };
    } else if (req.method === "POST" && path === "/api/v1/auth/webauthn/login/options") {
      const body = req.body as { identifier?: unknown } | null | undefined;
      if (typeof body?.identifier !== "string" || !body.identifier.trim()) return;
      const user = await this.userForIdentifier(body.identifier.trim());
      if (!user) return;
      orgId = user.orgId;
      actor = { id: user.id, label: user.username };
    } else if (req.method === "POST" && path === "/api/v1/auth/webauthn/login/verify") {
      const body = req.body as { challengeId?: unknown } | null | undefined;
      if (typeof body?.challengeId !== "string" || !UUID_PATTERN.test(body.challengeId)) return;
      const row = (
        await this.db.query<{ id: string; org_id: string; username: string }>(
          `SELECT u.id, u.org_id, u.username
             FROM webauthn_challenges c
             JOIN users u ON u.id=c.user_id
            WHERE c.id=$1 AND c.purpose='authentication' AND c.consumed_at IS NULL
            LIMIT 1`,
          [body.challengeId],
        )
      ).rows[0];
      if (!row) return;
      orgId = row.org_id;
      actor = { id: row.id, label: row.username };
    } else if (req.method === "POST" && path === "/api/v1/auth/devices/assert") {
      const body = req.body as { challengeId?: unknown } | null | undefined;
      if (typeof body?.challengeId !== "string" || !UUID_PATTERN.test(body.challengeId)) return;
      const row = (
        await this.db.query<{ id: string; org_id: string; username: string }>(
          `SELECT u.id, u.org_id, u.username
             FROM trusted_device_challenges c
             JOIN users u ON u.id=c.user_id
            WHERE c.id=$1 AND c.purpose='assertion' AND c.consumed_at IS NULL
            LIMIT 1`,
          [body.challengeId],
        )
      ).rows[0];
      if (!row) return;
      orgId = row.org_id;
      actor = { id: row.id, label: row.username };
    } else if (req.method === "POST" && path === "/api/v1/auth/directory/login") {
      const body = req.body as { identifier?: unknown } | null | undefined;
      if (typeof body?.identifier !== "string" || !body.identifier.trim()) return;
      const user = await this.userForIdentifier(body.identifier.trim());
      if (user) {
        orgId = user.orgId;
        actor = { id: user.id, label: user.username };
      } else {
        const provider = (
          await this.db.query<{ org_id: string }>(
            "SELECT org_id FROM directory_providers WHERE enabled=true ORDER BY org_id LIMIT 1",
          )
        ).rows[0];
        if (!provider) return;
        orgId = provider.org_id;
      }
    } else if (req.method === "GET" && path === "/api/v1/auth/oidc/callback") {
      const query = req.query as { state?: unknown } | null | undefined;
      if (typeof query?.state !== "string" || query.state.length > 512) return;
      const row = (
        await this.db.query<{ org_id: string }>(
          "SELECT org_id FROM oidc_transactions WHERE state_hash=$1 AND consumed_at IS NULL LIMIT 1",
          [sha256Hex(query.state)],
        )
      ).rows[0];
      if (!row) return;
      orgId = row.org_id;
    } else if (req.auth) {
      orgId = req.auth.user.orgId;
      actor = { id: req.auth.user.id, label: req.auth.user.username };
    } else {
      return;
    }

    const address = this.resolveRequestAddress(req);

    // SEC-B: an active time-boxed denial outranks every allow rule, including a
    // loopback bootstrap exception, because it is an explicit operator action.
    // Expiry is evaluated here, so lifting a block needs no background job.
    const denial = await findActiveDenial(this.db, orgId, address.ip);
    if (denial) {
      await recordAudit(this.db, {
        orgId,
        category: "security",
        severity: "warning",
        actorType: actor ? "user" : "anonymous",
        actorId: actor?.id ?? null,
        actorLabel: actor?.label ?? "",
        action: "security.network_denied",
        objectType: "ip_denial",
        objectId: denial.id,
        ip: address.ip,
        userAgent: req.headers["user-agent"] ?? "",
        detail: {
          reason: "ip_temporarily_denied",
          path,
          source: address.source,
          expiresAt: denial.expiresAt.toISOString(),
        },
      });
      throw new ApiError(403, "ACCESS_NETWORK_DENIED", PERSIAN_DENIED, {
        reason: "ip_temporarily_denied",
        ip: address.ip,
        source: address.source,
      });
    }

    const settings = await this.getSettings(orgId);
    const { decision } = this.evaluate(settings, address.ip);
    if (decision.allowed) return;

    await this.auditDenial({ req, orgId, actor, address, decision, settings });
    throw new ApiError(403, "ACCESS_NETWORK_DENIED", PERSIAN_DENIED, {
      reason: decision.reason,
      ip: address.ip,
      source: address.source,
    });
  };
}
