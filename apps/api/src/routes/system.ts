import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { SettingsUpdateSchema } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requireAuth, requirePermission, requirePasswordCurrent } from "../auth/context.js";
import { badRequest, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";

interface OrgRow {
  id: string;
  name: string;
  slug: string;
  logo_url: string;
  primary_color: string;
  theme: string;
  default_locale: string;
  announcement: string;
  maintenance_mode: boolean;
  footer_text: string;
  footer_url: string;
  footer_logo_url: string;
  login_title: string;
  login_subtitle: string;
  boot_title: string;
  boot_subtitle: string;
  copyright_text: string;
}

function safeBrandImage(value: string): string {
  if (!value) return "";
  if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value)) return value;
  if (/^https:\/\/[^\s"'<>]+$/i.test(value)) return value;
  return "";
}

function csvEscape(value: unknown): string {
  let s = String(value ?? "");
  // Neutralise spreadsheet formula injection before quoting. A cell starting
  // with =, +, -, @, tab or CR can execute when opened in Excel/LibreOffice.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * A passkey capability is only useful when the browser can actually create a
 * credential: a domain RP ID (not a bare IP) and a secure page origin.
 */
function passkeysUsable(config: RuntimeConfig): boolean {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(config.webauthnRpId)) return false;
  return config.webauthnOrigins.some((origin) => {
    try {
      const url = new URL(origin);
      return url.protocol === "https:" || url.hostname === "localhost";
    } catch {
      return false;
    }
  });
}

export async function registerSystemRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub; startedAt: number },
): Promise<void> {
  const { db, config, hub, startedAt } = deps;

  const healthHandler = async (_req: FastifyRequest, reply: FastifyReply) => {
    try {
      await db.query("SELECT 1");
      return reply.send({
        status: "ok",
        version: "0.1.0",
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        database: "ok",
        agentsOnline: hub.onlineHostIds().length,
      });
    } catch {
      return reply.code(503).send({ status: "degraded", database: "unavailable" });
    }
  };
  app.get("/health", healthHandler);
  app.get("/api/v1/health", healthHandler);

  const buildMetrics = async (): Promise<string> => {
    // Metrics contain only aggregate counts, no user identifiers.
    const [users, hosts, sessions, audit, onlineHosts] = await Promise.all([
      db.query<{ count: string }>("SELECT count(*)::text AS count FROM users WHERE status='active'"),
      db.query<{ total: string; online: string }>(
        "SELECT count(*)::text AS total, count(*) FILTER (WHERE status='online')::text AS online FROM hosts",
      ),
      db.query<{ status: string; count: string }>("SELECT status, count(*)::text AS count FROM sessions GROUP BY status"),
      db.query<{ count: string }>("SELECT count(*)::text AS count FROM audit_events WHERE category='security' AND created_at > now() - interval '24 hours'"),
      Promise.resolve(hub.onlineHostIds().length),
    ]);
    const sessionCount = (status: string) => Number(sessions.rows.find((r) => r.status === status)?.count ?? 0);
    const lines = [
      "# HELP netplus_up Process is serving requests.",
      "# TYPE netplus_up gauge",
      "netplus_up 1",
      "# HELP netplus_users_active Active portal users.",
      "# TYPE netplus_users_active gauge",
      `netplus_users_active ${Number(users.rows[0]?.count ?? 0)}`,
      "# HELP netplus_hosts_total Registered hosts.",
      "# TYPE netplus_hosts_total gauge",
      `netplus_hosts_total ${Number(hosts.rows[0]?.total ?? 0)}`,
      "# HELP netplus_hosts_online Hosts with a live agent WebSocket.",
      "# TYPE netplus_hosts_online gauge",
      `netplus_hosts_online ${onlineHosts}`,
      "# HELP netplus_sessions Session counts by state.",
      "# TYPE netplus_sessions gauge",
      `netplus_sessions{status=\"running\"} ${sessionCount("running")}`,
      `netplus_sessions{status=\"disconnected\"} ${sessionCount("disconnected")}`,
      `netplus_sessions{status=\"launching\"} ${sessionCount("launching")}`,
      "# HELP netplus_security_events_24h Security audit events in the last 24 hours.",
      "# TYPE netplus_security_events_24h gauge",
      `netplus_security_events_24h ${Number(audit.rows[0]?.count ?? 0)}`,
      "# HELP netplus_process_uptime_seconds Process uptime.",
      "# TYPE netplus_process_uptime_seconds counter",
      `netplus_process_uptime_seconds ${Math.floor((Date.now() - startedAt) / 1000)}`,
      "",
    ];
    return lines.join("\n");
  };

  app.get("/metrics", async (req, reply) => {
    // Aggregate metrics are still operational intelligence. Require a bearer
    // token when configured; otherwise only allow loopback scrapers.
    const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip);
    if (config.METRICS_TOKEN) {
      if (req.headers.authorization !== `Bearer ${config.METRICS_TOKEN}`) {
        reply.header("www-authenticate", "Bearer");
        return reply.code(401).send({ error: { code: "UNAUTHORIZED", message: "metrics token required" } });
      }
    } else if (!loopback) {
      return reply.code(403).send({ error: { code: "FORBIDDEN", message: "metrics are restricted to loopback unless METRICS_TOKEN is set" } });
    }
    reply.header("content-type", "text/plain; version=0.0.4; charset=utf-8");
    return reply.send(await buildMetrics());
  });

  // The admin monitoring page runs in a browser and cannot use the
  // loopback-only Prometheus scrapers endpoint. Keep that endpoint's
  // protection and expose the same aggregate text behind the same permission
  // as /admin/overview.
  app.get("/api/v1/admin/monitoring/metrics", async (req, reply) => {
    requirePermission(req, "users.read");
    reply.header("content-type", "text/plain; version=0.0.4; charset=utf-8");
    reply.header("cache-control", "no-store");
    return reply.send(await buildMetrics());
  });

  app.get("/api/v1/admin/overview", async (req, reply) => {
    const auth = requirePermission(req, "users.read");
    const orgId = auth.user.orgId;
    const [users, apps, groups, hosts, sessions, failed, critical, recentAudit, recentSessions, topApps] = await Promise.all([
      db.query<{ count: string }>("SELECT count(*)::text AS count FROM users WHERE org_id=$1 AND status='active'", [orgId]),
      db.query<{ count: string }>("SELECT count(*)::text AS count FROM applications WHERE org_id=$1 AND deleted_at IS NULL AND enabled", [orgId]),
      db.query<{ count: string }>("SELECT count(*)::text AS count FROM groups WHERE org_id=$1", [orgId]),
      db.query<{ total: string; maintenance: string }>(
        "SELECT count(*)::text AS total, count(*) FILTER (WHERE maintenance)::text AS maintenance FROM hosts WHERE org_id=$1",
        [orgId],
      ),
      db.query<{ status: string; count: string }>(
        "SELECT status, count(*)::text AS count FROM sessions WHERE org_id=$1 AND status IN ('requested','launching','running','disconnected') GROUP BY status",
        [orgId],
      ),
      db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM audit_events WHERE org_id=$1 AND action='auth.login_failed' AND created_at > now() - interval '24 hours'",
        [orgId],
      ),
      db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM audit_events WHERE org_id=$1 AND severity='critical' AND created_at > now() - interval '24 hours'",
        [orgId],
      ),
      db.query(
        `SELECT id, category, severity, actor_label, action, object_type, object_id, created_at
           FROM audit_events WHERE org_id=$1 ORDER BY created_at DESC LIMIT 10`,
        [orgId],
      ),
      db.query(
        `SELECT s.id, s.status, s.created_at, u.display_name AS user_name, a.name AS application_name, h.name AS host_name
           FROM sessions s JOIN users u ON u.id=s.user_id JOIN applications a ON a.id=s.application_id JOIN hosts h ON h.id=s.host_id
          WHERE s.org_id=$1 ORDER BY s.created_at DESC LIMIT 8`,
        [orgId],
      ),
      db.query(
        `SELECT a.name, count(*)::int AS launches
           FROM sessions s JOIN applications a ON a.id=s.application_id
          WHERE s.org_id=$1 AND s.created_at > now() - interval '7 days'
          GROUP BY a.name ORDER BY launches DESC LIMIT 5`,
        [orgId],
      ),
    ]);
    const hostRows = await db.query<{ id: string; name: string; status: string; maintenance: boolean }>(
      "SELECT id, name, status, maintenance FROM hosts WHERE org_id=$1 ORDER BY name",
      [orgId],
    );
    const sessionCount = (status: string) => Number(sessions.rows.find((r) => r.status === status)?.count ?? 0);
    return reply.send({
      counts: {
        users: Number(users.rows[0]?.count ?? 0),
        applications: Number(apps.rows[0]?.count ?? 0),
        groups: Number(groups.rows[0]?.count ?? 0),
        hosts: Number(hosts.rows[0]?.total ?? 0),
        hostsOnline: hub.onlineHostIds().length,
        hostsMaintenance: Number(hosts.rows[0]?.maintenance ?? 0),
        activeSessions: sessionCount("running") + sessionCount("disconnected") + sessionCount("launching") + sessionCount("requested"),
        failedLogins24h: Number(failed.rows[0]?.count ?? 0),
        criticalEvents24h: Number(critical.rows[0]?.count ?? 0),
      },
      sessionsByStatus: sessions.rows,
      recentAudit: recentAudit.rows,
      recentSessions: recentSessions.rows,
      topApplications: topApps.rows,
      hosts: hostRows.rows.map((h) => ({ ...h, online: hub.isOnline(h.id) })),
      serverTime: new Date().toISOString(),
      version: "0.1.0",
    });
  });

  app.get("/api/v1/admin/settings", async (req, reply) => {
    const auth = requirePermission(req, "settings.read");
    const org = (await db.query<OrgRow>("SELECT * FROM organizations WHERE id=$1", [auth.user.orgId])).rows[0];
    if (!org) throw badRequest("سازمان یافت نشد");
    return reply.send({
      settings: {
        organizationName: org.name,
        logoUrl: org.logo_url,
        primaryColor: org.primary_color,
        theme: org.theme,
        defaultLocale: org.default_locale,
        announcement: org.announcement,
        maintenanceMode: org.maintenance_mode,
        footerText: org.footer_text,
        footerUrl: org.footer_url,
        footerLogoUrl: org.footer_logo_url,
        loginTitle: org.login_title,
        loginSubtitle: org.login_subtitle,
        bootTitle: org.boot_title,
        bootSubtitle: org.boot_subtitle,
        copyrightText: org.copyright_text,
      },
    });
  });

  app.patch("/api/v1/admin/settings", async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    const body = parseBody(SettingsUpdateSchema, req.body);
    if (body.logoUrl !== undefined && body.logoUrl !== "" && safeBrandImage(body.logoUrl) === "") {
      throw badRequest("نشانی لوگو معتبر نیست");
    }
    if (body.footerLogoUrl !== undefined && body.footerLogoUrl !== "" && safeBrandImage(body.footerLogoUrl) === "") {
      throw badRequest("نشانی لوگوی پاورقی معتبر نیست");
    }
    await db.query(
      `UPDATE organizations SET
        name=coalesce($2,name), logo_url=coalesce($3,logo_url), primary_color=coalesce($4,primary_color),
        theme=coalesce($5,theme), default_locale=coalesce($6,default_locale), announcement=coalesce($7,announcement),
        maintenance_mode=coalesce($8,maintenance_mode), footer_text=coalesce($9,footer_text),
        footer_url=coalesce($10,footer_url), footer_logo_url=coalesce($11,footer_logo_url),
        login_title=coalesce($12,login_title), login_subtitle=coalesce($13,login_subtitle),
        boot_title=coalesce($14,boot_title), boot_subtitle=coalesce($15,boot_subtitle),
        copyright_text=coalesce($16,copyright_text)
       WHERE id=$1`,
      [
        auth.user.orgId,
        body.organizationName ?? null,
        body.logoUrl !== undefined ? safeBrandImage(body.logoUrl) : null,
        body.primaryColor ?? null,
        body.theme ?? null,
        body.defaultLocale ?? null,
        body.announcement ?? null,
        body.maintenanceMode ?? null,
        body.footerText ?? null,
        body.footerUrl ?? null,
        body.footerLogoUrl !== undefined ? safeBrandImage(body.footerLogoUrl) : null,
        body.loginTitle ?? null,
        body.loginSubtitle ?? null,
        body.bootTitle ?? null,
        body.bootSubtitle ?? null,
        body.copyrightText ?? null,
      ],
    );
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "settings.updated",
      ip: clientIp(req),
      detail: { fields: Object.keys(body) },
    });
    return reply.send({ ok: true });
  });

  app.get("/api/v1/admin/reports/usage", async (req, reply) => {
    const auth = requirePermission(req, "reports.read");
    const days = Math.min(90, Math.max(1, Number((req.query as { days?: string }).days ?? 7)));
    const [byApp, byUser, byDay, totals] = await Promise.all([
      db.query(
        `SELECT a.name, count(*)::int AS sessions, coalesce(sum(extract(epoch from (coalesce(s.ended_at, now())-s.created_at))),0)::int AS duration_seconds
           FROM sessions s JOIN applications a ON a.id=s.application_id
          WHERE s.org_id=$1 AND s.created_at > now() - ($2 || ' days')::interval
          GROUP BY a.name ORDER BY sessions DESC LIMIT 20`,
        [auth.user.orgId, days],
      ),
      db.query(
        `SELECT u.display_name, u.username, count(*)::int AS sessions
           FROM sessions s JOIN users u ON u.id=s.user_id
          WHERE s.org_id=$1 AND s.created_at > now() - ($2 || ' days')::interval
          GROUP BY u.display_name, u.username ORDER BY sessions DESC LIMIT 20`,
        [auth.user.orgId, days],
      ),
      db.query(
        `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::int AS sessions
           FROM sessions WHERE org_id=$1 AND created_at > now() - ($2 || ' days')::interval
          GROUP BY 1 ORDER BY 1`,
        [auth.user.orgId, days],
      ),
      db.query(
        `SELECT count(*)::int AS total_sessions,
                count(*) FILTER (WHERE status IN ('running','disconnected'))::int AS active_sessions,
                coalesce(avg(extract(epoch from (coalesce(ended_at, now())-created_at))),0)::int AS avg_duration_seconds
           FROM sessions WHERE org_id=$1 AND created_at > now() - ($2 || ' days')::interval`,
        [auth.user.orgId, days],
      ),
    ]);
    return reply.send({
      days,
      totals: totals.rows[0],
      byApplication: byApp.rows,
      byUser: byUser.rows,
      byDay: byDay.rows,
    });
  });

  app.get("/api/v1/admin/reports/sessions.csv", async (req, reply) => {
    const auth = requirePermission(req, "reports.read");
    const days = Math.min(90, Math.max(1, Number((req.query as { days?: string }).days ?? 30)));
    const rows = await db.query(
      `SELECT s.created_at, s.ended_at, s.status, u.username, a.name AS application, h.name AS host, s.end_reason
         FROM sessions s JOIN users u ON u.id=s.user_id JOIN applications a ON a.id=s.application_id JOIN hosts h ON h.id=s.host_id
        WHERE s.org_id=$1 AND s.created_at > now() - ($2 || ' days')::interval ORDER BY s.created_at DESC LIMIT 50000`,
      [auth.user.orgId, days],
    );
    const lines = ["created_at,ended_at,status,user,application,host,end_reason"];
    for (const row of rows.rows as Record<string, unknown>[]) {
      lines.push([row.created_at, row.ended_at, row.status, row.username, row.application, row.host, row.end_reason].map(csvEscape).join(","));
    }
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "audit",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "report.sessions_exported",
      ip: clientIp(req),
      detail: { days, rows: rows.rows.length },
    });
    reply.header("content-type", "text/csv; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="netplus-sessions-${new Date().toISOString().slice(0, 10)}.csv"`);
    return reply.send("\ufeff" + lines.join("\r\n"));
  });

  app.get("/api/v1/admin/backup/export", async (req, reply) => {
    const auth = requirePermission(req, "backups.read");
    const orgId = auth.user.orgId;
    const [org, roles, groups, users, apps, assignments, hosts] = await Promise.all([
      db.query(
        `SELECT id, name, slug, logo_url, primary_color, theme, default_locale, announcement, maintenance_mode,
                footer_text, footer_url, footer_logo_url, login_title, login_subtitle, boot_title, boot_subtitle, copyright_text
           FROM organizations WHERE id=$1`,
        [orgId],
      ),
      db.query("SELECT id, key, name, description, permissions, is_system FROM roles WHERE org_id=$1", [orgId]),
      db.query("SELECT id, name, description FROM groups WHERE org_id=$1", [orgId]),
      db.query(
        `SELECT u.id, u.username, u.display_name, u.status, u.must_change_password,
                (SELECT array_agg(role_id) FROM user_roles WHERE user_id=u.id) AS role_ids
           FROM users u WHERE u.org_id=$1`,
        [orgId],
      ),
      db.query(
        `SELECT id, name, description, kind, executable_path, arguments, working_directory, environment, icon, category,
                host_id, enabled, instance_limit, session_timeout_seconds, idle_timeout_seconds, reuse_sessions, policy, schedule
           FROM applications WHERE org_id=$1 AND deleted_at IS NULL`,
        [orgId],
      ),
      db.query("SELECT id, application_id, principal_type, principal_id, effect, policy_overrides, enabled FROM application_assignments WHERE org_id=$1", [orgId]),
      db.query("SELECT id, name, hostname, os, version, maintenance, weight, public_key_pem FROM hosts WHERE org_id=$1", [orgId]),
    ]);
    const bundle = {
      format: "netplus.config.v1",
      exportedAt: new Date().toISOString(),
      organization: org.rows[0],
      roles: roles.rows,
      groups: groups.rows,
      users: users.rows,
      applications: apps.rows,
      assignments: assignments.rows,
      hosts: hosts.rows,
      notes: "Secrets (password hashes, MFA secrets, enrollment tokens) are deliberately excluded.",
    };
    await recordAudit(db, {
      orgId,
      category: "audit",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "backup.configuration_exported",
      ip: clientIp(req),
    });
    reply.header("content-disposition", `attachment; filename="netplus-config-${new Date().toISOString().slice(0, 10)}.json"`);
    return reply.send(bundle);
  });

  app.get("/api/v1/admin/alerts", async (req, reply) => {
    const auth = requirePermission(req, "security.read");
    const rows = await db.query(
      "SELECT id, severity, title, detail, acknowledged_at, created_at FROM alerts WHERE org_id=$1 ORDER BY created_at DESC LIMIT 100",
      [auth.user.orgId],
    );
    return reply.send({ alerts: rows.rows });
  });

  // Runtime capabilities are explicit so the UI never presents a feature as
  // working when its native/enterprise dependency is not installed.
  app.get("/api/v1/admin/capabilities", async (req, reply) => {
    requirePermission(req, "settings.read");
    return reply.send({
      capabilities: {
        websocketFrameTransport: true,
        webrtcTransport: false,
        rdpCompatibilityTransport: false,
        remotePrinting: false,
        sessionRecording: true,
        sessionShadowing: true,
        nativeApplicationIsolation: false,
        multiHostBroker: true,
        loadBalancing: true,
        passkeys: passkeysUsable(config),
        saml: false,
        oidc: true,
        ldap: false,
        activeDirectory: false,
        virtualPrinter: false,
        multiMonitor: true,
        microphoneRedirection: false,
        audioRedirection: false,
      },
      notes: {
        websocketFrameTransport: "JPEG/WebP window frames over authenticated WebSocket (secure fallback transport).",
        multiMonitor: "Desktop sessions can list the host's displays and switch the captured monitor at runtime; applications are still captured by window and are not moved between displays.",
        nativeApplicationIsolation: "Requires the Windows service/session-worker isolation phase; not claimed by the portal.",
        rdpCompatibilityTransport: "Requires a vetted FreeRDP/Guacamole adapter and a licensed Windows host.",
        remotePrinting: "Requires a signed virtual printer driver or an explicit PDF workflow.",
        passkeys: "WebAuthn/passkeys are implemented; availability depends on browser support and a non-IP RP ID, and physical-authenticator acceptance is still pending.",
        oidc: "Generic OpenID Connect Authorization Code + PKCE is implemented when OIDC_ISSUER/CLIENT_ID/REDIRECT_URI are configured; SAML, LDAP/AD and vendor-specific claim mappings are not included.",
      },
      generatedAt: new Date().toISOString(),
    });
  });

  // Keep references so the route registration signature stays explicit.
  void config;
}
