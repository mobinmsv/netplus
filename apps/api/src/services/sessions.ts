import { randomUUID } from "node:crypto";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentLaunchApp } from "@netplus/shared";
import { signCompactToken, sha256Hex } from "../lib/crypto.js";
import { recordAudit, recordSessionEvent } from "../lib/audit.js";
import { conflict, forbidden, notFound, serviceUnavailable } from "../lib/errors.js";
import { ApiError } from "../lib/errors.js";
import { evaluateAccessForUser, requireApplicationLaunchAccess, type ApplicationRow } from "./authorization.js";
import { loadWorkingWindows } from "./working-hours.js";
import { endObserversForSession, expireObservers } from "./session-observer.js";
import { isWithinWorkingWindows } from "@netplus/shared";
import { withTransaction } from "../db/index.js";
import { selectHost, type HostCandidate } from "./broker.js";
import type { AgentHub } from "./agent-hub.js";
import { closeRdpSessionSockets } from "./rdp-session-sockets.js";
import { assertHostLaunchIsolation, type HostCapabilities } from "./isolation.js";
import { monitorsFromCapabilities, resolveMonitorSelection } from "./display.js";

export interface SessionRow {
  id: string;
  org_id: string;
  user_id: string;
  application_id: string;
  host_id: string;
  status: "requested" | "launching" | "running" | "disconnected" | "ended" | "failed";
  jti: string;
  pid: number | null;
  client_ip: string;
  user_agent: string;
  created_at: Date;
  connected_at: Date | null;
  last_heartbeat_at: Date | null;
  ended_at: Date | null;
  end_reason: string | null;
  metadata: Record<string, unknown>;
  windows_sid: string | null;
  transport: "agent" | "rdp";
}

const SESSION_COLUMNS = `id, org_id, user_id, application_id, host_id, status, jti, pid, client_ip, user_agent,
  created_at, connected_at, last_heartbeat_at, ended_at, end_reason, metadata, windows_sid, transport`;

export function issueSessionToken(config: Pick<RuntimeConfig, "controlKeys">, sessionId: string, userId: string, authSessionId: string, ttlSeconds = 900): {
  token: string;
  expiresAt: Date;
} {
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  const token = signCompactToken(
    {
      v: 1,
      typ: "session",
      sid: sessionId,
      sub: userId,
      asid: authSessionId,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(expiresAt.getTime() / 1000),
    },
    config.controlKeys.privateKeyPem,
  );
  return { token, expiresAt };
}

async function hostCandidates(db: Db, orgId: string, hub: AgentHub): Promise<HostCandidate[]> {
  const rows = await db.query<{ id: string; status: string; maintenance: boolean; weight: number }>(
    "SELECT id, status, maintenance, weight FROM hosts WHERE org_id = $1",
    [orgId],
  );
  const counts = await db.query<{ host_id: string; count: string }>(
    `SELECT host_id, count(*)::text AS count FROM sessions
      WHERE status IN ('requested','launching','running','disconnected') GROUP BY host_id`,
  );
  const countMap = new Map(counts.rows.map((r) => [r.host_id, Number(r.count)]));
  return rows.rows.map((r) => ({
    id: r.id,
    status: hub.isOnline(r.id) && !r.maintenance ? "online" : r.maintenance ? "maintenance" : "offline",
    maintenance: r.maintenance,
    weight: r.weight,
    activeSessions: countMap.get(r.id) ?? 0,
  }));
}

export async function chooseHostForApplication(
  db: Db,
  orgId: string,
  app: { host_id: string | null },
  hub: AgentHub,
  forcedHostId?: string,
): Promise<HostCandidate | null> {
  const candidates = await hostCandidates(db, orgId, hub);
  if (forcedHostId) return candidates.find((candidate) => candidate.id === forcedHostId && candidate.status === "online") ?? null;
  return selectHost(candidates, app.host_id);
}

export interface LaunchResult {
  session: SessionRow;
  ticket: string;
  sessionToken: string;
  sessionTokenExpiresAt: Date;
  application: ApplicationRow;
}

export async function launchApplication(
  db: Db,
  config: RuntimeConfig,
  hub: AgentHub,
  args: {
    orgId: string;
    userId: string;
    userLabel: string;
    applicationId: string;
    ip: string;
    userAgent: string;
    authSessionId: string;
    /**
     * Desktop sessions only: the monitor id chosen by the user. Validated
     * against the host's last reported monitor list before the launch message.
     */
    monitorId?: unknown;
    /** Broker allocation: the validated Windows SID of the requesting user. */
    windowsSid?: string;
    /** Broker flags, e.g. shared-console allocation, merged into session metadata. */
    sessionMetadata?: Record<string, unknown>;
    /** Broker allocation: use this already-checked host instead of load balancing. */
    forcedHostId?: string;
  },
): Promise<LaunchResult> {
  const { application, policy } = await requireApplicationLaunchAccess(
    db,
    args.orgId,
    args.userId,
    args.userLabel,
    args.applicationId,
    { ip: args.ip, userAgent: args.userAgent },
  );
  if (application.kind === "application" && !application.executable_path) {
    throw conflict("این برنامه مسیر اجرایی ندارد", "APPLICATION_NOT_CONFIGURED");
  }
  const host = await chooseHostForApplication(db, args.orgId, application, hub, args.forcedHostId);
  if (!host) throw serviceUnavailable("هیچ میزبان آنلاینی برای اجرای این برنامه وجود ندارد", "NO_HOST_AVAILABLE");

  // Server-side isolation gate: hiding the launch button is not enforcement.
  // The host reports measured health; a production control plane refuses a
  // restricted launch when the host has not proved the requested profile.
  const hostCapabilities = await db.query<{ capabilities: HostCapabilities }>(
    "SELECT capabilities FROM hosts WHERE id=$1",
    [host.id],
  );
  // Multi-monitor placement is a desktop-session capability. An explicit
  // request must match a monitor from the signed hello; an absent request
  // selects the reported primary explicitly and records that choice.
  let selectedMonitorId: number | undefined;
  if (application.kind === "desktop") {
    const selection = resolveMonitorSelection(monitorsFromCapabilities(hostCapabilities.rows[0]?.capabilities), args.monitorId);
    if (!selection.ok) {
      const message =
        selection.code === "MONITOR_INVALID"
          ? "شناسه‌ی نمایشگر معتبر نیست"
          : selection.code === "MONITOR_NOT_FOUND"
            ? "نمایشگر انتخاب‌شده روی این میزبان وجود ندارد"
            : "این میزبان فهرست نمایشگرها را گزارش نکرده است";
      throw new ApiError(400, selection.code, message);
    }
    selectedMonitorId = selection.monitor?.id;
  } else if (args.monitorId !== undefined && args.monitorId !== null) {
    throw new ApiError(400, "DISPLAY_NOT_DESKTOP", "انتخاب نمایشگر فقط برای نشست دسکتاپ مجاز است");
  }
  assertHostLaunchIsolation({
    capabilities: hostCapabilities.rows[0]?.capabilities ?? null,
    policy: {
      mode: config.isolationProfile,
      required: config.isolationRequired,
      requireFileBoundary: config.isolationRequireFileBoundary,
    },
    appKind: application.kind,
  });

  const jti = randomUUID();
  // Serialize the instance-limit check and session insert per user+application.
  // Without this advisory transaction lock two concurrent requests can both see
  // count < limit and create one session too many.
  const session = await withTransaction(db, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${args.userId}:${application.id}`]);
    const active = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM sessions
        WHERE user_id = $1 AND application_id = $2
          AND status IN ('requested','launching','running','disconnected')`,
      [args.userId, application.id],
    );
    if (Number(active.rows[0]?.count ?? 0) >= application.instance_limit) {
      throw conflict("حداکثر تعداد نشست هم‌زمان این برنامه برای شما باز است", "INSTANCE_LIMIT");
    }
    const inserted = await client.query<SessionRow>(
      `INSERT INTO sessions (org_id, user_id, application_id, host_id, status, jti, client_ip, user_agent, metadata, windows_sid)
       VALUES ($1,$2,$3,$4,'launching',$5,$6,$7,$8::jsonb,$9) RETURNING ${SESSION_COLUMNS}`,
      [
        args.orgId,
        args.userId,
        application.id,
        host.id,
        jti,
        args.ip,
        args.userAgent,
        JSON.stringify({
          policy,
          ...(selectedMonitorId !== undefined ? { monitorId: selectedMonitorId } : {}),
          ...(args.sessionMetadata ?? {}),
        }),
        args.windowsSid ?? null,
      ],
    );
    await client.query(
      `INSERT INTO launch_tickets (jti, session_id, user_id, application_id, host_id, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [jti, inserted.rows[0]!.id, args.userId, application.id, host.id, new Date(Date.now() + 60_000)],
    );
    return inserted.rows[0]!;
  });
  const ticketExpiresAt = new Date(Date.now() + 60_000);
  const ticket = signCompactToken(
    {
      v: 1,
      typ: "launch",
      jti,
      sid: session.id,
      sub: args.userId,
      app: application.id,
      host: host.id,
      policy: sha256Hex(JSON.stringify(policy)),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(ticketExpiresAt.getTime() / 1000),
    },
    config.controlKeys.privateKeyPem,
  );
  const agentApp: AgentLaunchApp = {
    id: application.id,
    name: application.name,
    kind: application.kind,
    executablePath: application.executable_path,
    arguments: application.arguments,
    workingDirectory: application.working_directory,
    environment: application.environment ?? {},
    captureMode: application.kind === "desktop" ? "desktop" : policy.captureMode,
    policy: {
      clipboard: policy.clipboard,
      fileTransfer: policy.fileTransfer,
      printing: policy.printing,
      audio: policy.audio,
      microphone: policy.microphone,
      webcam: policy.webcam,
      allowedChildProcesses: policy.allowedChildProcesses,
      allowedDirectories: policy.allowedDirectories,
      allowedExtensions: policy.allowedExtensions,
      fileSizeLimitMb: policy.fileSizeLimitMb,
      network: policy.network,
      sessionRecording: policy.sessionRecording,
    },
  };
  const sent = hub.sendToAgent(host.id, {
    type: "launch",
    sessionId: session.id,
    ticket,
    app: agentApp,
    ...(selectedMonitorId !== undefined ? { monitorId: selectedMonitorId } : {}),
    ...(args.windowsSid ? { windowsSid: args.windowsSid } : {}),
    limits: {
      maxSessionSeconds: application.session_timeout_seconds,
      idleSeconds: application.idle_timeout_seconds,
    },
  });
  if (!sent) {
    await db.query("UPDATE sessions SET status='failed', ended_at=now(), end_reason='host_offline' WHERE id=$1", [session.id]);
    throw serviceUnavailable("میزبان انتخاب‌شده در دسترس نیست", "HOST_OFFLINE");
  }
  await recordSessionEvent(db, session.id, "launch_requested", { hostId: host.id, applicationId: application.id });
  await recordAudit(db, {
    orgId: args.orgId,
    category: "session",
    actorType: "user",
    actorId: args.userId,
    actorLabel: args.userLabel,
    action: "session.launch_requested",
    objectType: "session",
    objectId: session.id,
    ip: args.ip,
    userAgent: args.userAgent,
    detail: { applicationId: application.id, hostId: host.id, policy, ...(selectedMonitorId !== undefined ? { monitorId: selectedMonitorId } : {}) },
  });
  const sessionToken = issueSessionToken(config, session.id, args.userId, args.authSessionId);
  return {
    session,
    ticket,
    sessionToken: sessionToken.token,
    sessionTokenExpiresAt: sessionToken.expiresAt,
    application,
  };
}

export async function getSessionForUser(
  db: Db,
  userId: string,
  sessionId: string,
): Promise<SessionRow | null> {
  const row = await db.query<SessionRow>(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE id=$1 AND user_id=$2`, [sessionId, userId]);
  return row.rows[0] ?? null;
}

export async function getSession(db: Db, sessionId: string): Promise<SessionRow | null> {
  const row = await db.query<SessionRow>(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE id=$1`, [sessionId]);
  return row.rows[0] ?? null;
}

export async function reconnectSession(
  db: Db,
  config: RuntimeConfig,
  hub: AgentHub,
  userId: string,
  sessionId: string,
  authSessionId: string,
): Promise<{ session: SessionRow; token: string; expiresAt: Date }> {
  const session = await getSessionForUser(db, userId, sessionId);
  if (!session) throw notFound("نشست یافت نشد");
  if (session.transport === "rdp") {
    throw conflict("این نشست RDP از مسیر برنامه دوباره متصل می‌شود", "RDP_RECONNECT_VIA_APP");
  }
  if (!["running", "disconnected", "launching"].includes(session.status)) {
    throw conflict("این نشست دیگر قابل اتصال نیست", "SESSION_NOT_ACTIVE");
  }
  if (!hub.isOnline(session.host_id)) throw serviceUnavailable("میزبان این نشست آفلاین است", "HOST_OFFLINE");
  // Re-evaluate assignment/schedule/enabled state on every reconnect. A launch
  // decision is not permanent: a schedule can close or an assignment can be
  // removed while the remote app is still running.
  const access = await evaluateAccessForUser(db, session.org_id, userId, session.application_id);
  if (!access.decision.allowed) {
    await terminateSession(db, hub, session.id, "access_revoked", { type: "system" });
    throw forbidden("دسترسی شما به این برنامه دیگر معتبر نیست", "APPLICATION_ACCESS_REVOKED");
  }
  // Working hours are re-checked on reconnect for the same reason: a launch
  // decision is not permanent. Closing the window ends the session instead of
  // merely refusing to re-attach, so an open socket cannot outlive the policy.
  const workingHours = isWithinWorkingWindows(await loadWorkingWindows(db, session.org_id, userId));
  if (!workingHours.allowed) {
    await terminateSession(db, hub, session.id, "outside_working_hours", { type: "system" });
    await recordAudit(db, {
      orgId: session.org_id,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: userId,
      action: "session.reconnect_denied",
      objectType: "session",
      objectId: session.id,
      detail: { reason: "OUTSIDE_WORKING_HOURS", windowId: workingHours.windowId },
    });
    throw forbidden("خارج از بازه‌ی کاری مجاز هستید", "OUTSIDE_WORKING_HOURS");
  }
  const token = issueSessionToken(config, session.id, userId, authSessionId);
  return { session, token: token.token, expiresAt: token.expiresAt };
}

export interface TerminateResult {
  session: SessionRow;
  alreadyEnded: boolean;
}

export async function terminateSession(
  db: Db,
  hub: AgentHub,
  sessionId: string,
  reason: string,
  actor: { type: "user" | "system" | "admin"; id?: string | null; label?: string },
): Promise<TerminateResult> {
  const current = await getSession(db, sessionId);
  if (!current) throw notFound("نشست یافت نشد");
  if (["ended", "failed"].includes(current.status)) return { session: current, alreadyEnded: true };
  const updated = (
    await db.query<SessionRow>(
      `UPDATE sessions SET status='ended', ended_at=now(), end_reason=$2
        WHERE id=$1 AND status NOT IN ('ended','failed') RETURNING ${SESSION_COLUMNS}`,
      [sessionId, reason],
    )
  ).rows[0];
  if (!updated) return { session: current, alreadyEnded: true };
  if (updated.transport === "rdp") {
    closeRdpSessionSockets(sessionId, reason);
  } else {
    hub.sendToAgent(updated.host_id, { type: "terminate", sessionId, reason });
    hub.sendToSessionClients(sessionId, { type: "status", status: "ended", reason });
  }
  // End observer grants first so the audit names the session-end reason, then
  // close every attached socket.
  await endObserversForSession(db, sessionId, reason === "access_revoked" ? "permission_revoked" : "session_ended");
  if (updated.transport !== "rdp") hub.closeSessionClients(sessionId, 4000, reason);
  await recordSessionEvent(db, sessionId, "ended", { reason });
  await recordAudit(db, {
    orgId: updated.org_id,
    category: "session",
    severity: reason === "access_revoked" ? "warning" : "info",
    actorType: actor.type === "system" ? "system" : "user",
    actorId: actor.id ?? null,
    actorLabel: actor.label ?? "",
    action: "session.terminated",
    objectType: "session",
    objectId: sessionId,
    detail: { reason },
  });
  return { session: updated, alreadyEnded: false };
}

export async function terminateSessionsForUser(
  db: Db,
  hub: AgentHub,
  orgId: string,
  userId: string,
  applicationId: string | null,
  reason: string,
): Promise<number> {
  const rows = await db.query<{ id: string }>(
    `SELECT id FROM sessions WHERE org_id=$1 AND user_id=$2
       AND ($3::uuid IS NULL OR application_id=$3)
       AND status IN ('requested','launching','running','disconnected')`,
    [orgId, userId, applicationId],
  );
  let count = 0;
  for (const row of rows.rows) {
    const result = await terminateSession(db, hub, row.id, reason, { type: "system" });
    if (!result.alreadyEnded) count++;
  }
  return count;
}

/** Revoke active sessions affected by an assignment or group membership change. */
export async function revokeFromAssignmentChange(
  db: Db,
  hub: AgentHub,
  orgId: string,
  applicationId: string,
  principalType: "user" | "group",
  principalId: string,
): Promise<number> {
  const users =
    principalType === "user"
      ? [{ id: principalId }]
      : (await db.query<{ id: string }>("SELECT user_id AS id FROM group_members WHERE group_id=$1", [principalId])).rows;
  let count = 0;
  for (const user of users) {
    count += await terminateSessionsForUser(db, hub, orgId, user.id, applicationId, "access_revoked");
  }
  return count;
}

export function startSessionSweeper(db: Db, hub: AgentHub): NodeJS.Timeout {
  const tick = async () => {
    try {
      const stale = await db.query<SessionRow>(
        `SELECT s.*, a.session_timeout_seconds, a.idle_timeout_seconds
           FROM sessions s JOIN applications a ON a.id = s.application_id
          WHERE s.status IN ('launching','running','disconnected')
            AND (
              (s.status = 'launching' AND s.created_at < now() - interval '2 minutes')
              OR (s.created_at < now() - (a.session_timeout_seconds || ' seconds')::interval)
              OR (s.status = 'disconnected' AND s.last_heartbeat_at < now() - interval '10 minutes')
              OR (s.status = 'running' AND coalesce(s.last_heartbeat_at, s.connected_at, s.created_at)
                    < now() - (a.idle_timeout_seconds || ' seconds')::interval)
            )
          LIMIT 100`,
      );
      for (const row of stale.rows) {
        const reason = row.status === "launching" ? "launch_timeout" : row.status === "disconnected" ? "disconnected_timeout" : "session_timeout";
        await terminateSession(db, hub, row.id, reason, { type: "system" });
      }
      // Schedules are a security control, not just a launch-time hint. Evaluate
      // only scheduled applications to keep this sweep cheap, and terminate a
      // session once the current time falls outside its allowed window.
      const scheduled = await db.query<{ id: string; org_id: string; user_id: string; application_id: string }>(
        `SELECT s.id, s.org_id, s.user_id, s.application_id
           FROM sessions s JOIN applications a ON a.id=s.application_id
          WHERE s.status IN ('launching','running','disconnected')
            AND a.schedule IS NOT NULL
          LIMIT 500`,
      );
      for (const row of scheduled.rows) {
        try {
          const access = await evaluateAccessForUser(db, row.org_id, row.user_id, row.application_id);
          if (!access.decision.allowed) {
            await terminateSession(db, hub, row.id, "access_revoked", { type: "system" });
          }
        } catch {
          /* application/user removed; the stale-session sweep handles it */
        }
      }
      const orphaned = await db.query<{ id: string; host_id: string }>(
        `SELECT id, host_id FROM sessions WHERE status='running' AND transport='agent'`,
      );
      for (const row of orphaned.rows) {
        if (!hub.isOnline(row.host_id)) {
          await db.query("UPDATE sessions SET status='disconnected', last_heartbeat_at=now() WHERE id=$1 AND status='running'", [row.id]);
        }
      }
      await expireObservers(db);
      await db.query("UPDATE hosts SET status='offline' WHERE last_seen_at < now() - interval '2 minutes' AND status='online'");
    } catch (error) {
      console.error("[sessions] sweeper error", error);
    }
  };
  const timer = setInterval(() => void tick(), 30_000);
  timer.unref();
  return timer;
}
