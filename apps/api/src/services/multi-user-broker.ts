import {
  HostCapabilitySchema,
  type HostCapability,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { conflict, forbidden, notFound } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import type { AgentHub } from "./agent-hub.js";
import {
  chooseHostForApplication,
  getSessionForUser,
  issueSessionToken,
  launchApplication,
  reconnectSession,
  terminateSession,
  type LaunchResult,
  type SessionRow,
} from "./sessions.js";

/**
 * Multi-user session broker.
 *
 * The broker is deliberately conservative: a Windows client host reports
 * independentSessionSupport=no, so at most ONE shared-console interactive
 * session may exist on it. A second NetPlus user is refused instead of being
 * silently attached to another user's desktop. Independent sessions require a
 * host capability of `yes` AND an agent that advertises `multi-session-worker`;
 * the current agent does not, so a second session on a server is refused with
 * MULTI_USER_WORKER_UNAVAILABLE rather than pretending it is isolated.
 */

export interface WindowsIdentityRow {
  id: string;
  sid: string;
  username: string;
  domain: string | null;
  provider: string;
  disabled: boolean;
}

export interface AllocationSession {
  id: string;
  userId: string;
  applicationId: string;
  windowsSid: string | null;
}

export interface AllocationFacts {
  independentSessionSupport: HostCapability["independentSessionSupport"];
  concurrentSessionCapacity: number | "unknown";
  reportedCapabilities: string[];
  activeSessions: AllocationSession[];
  requesterUserId: string;
  requesterSid: string;
  applicationId: string;
}

export type AllocationDecision =
  | { allow: true; sharedConsole: boolean; reuseSessionId?: string }
  | { allow: false; code: string; message: string };

/** Pure allocation policy, unit-tested without a database or host. */
export function evaluateAllocation(facts: AllocationFacts): AllocationDecision {
  const active = facts.activeSessions;
  const sameOwnerSameApp = active.find(
    (session) => session.userId === facts.requesterUserId && session.applicationId === facts.applicationId,
  );
  if (sameOwnerSameApp) {
    return { allow: true, sharedConsole: false, reuseSessionId: sameOwnerSameApp.id };
  }

  const otherOwner = active.find(
    (session) =>
      session.userId !== facts.requesterUserId &&
      (!session.windowsSid || session.windowsSid.toUpperCase() !== facts.requesterSid.toUpperCase()),
  );

  if (facts.independentSessionSupport === "unknown") {
    return {
      allow: false,
      code: "HOST_CAPABILITY_UNKNOWN",
      message: "قابلیت چندکاربره‌ی میزبان مشخص نیست؛ ابتدا قابلیت میزبان را تازه کنید",
    };
  }

  if (facts.independentSessionSupport === "no") {
    if (otherOwner) {
      return {
        allow: false,
        code: "HOST_SINGLE_SESSION_IN_USE",
        message: "این میزبان تنها یک نشست تعاملی دارد و در اختیار کاربر دیگری است",
      };
    }
    if (active.length > 0) {
      // Same owner, different application: one shared console still means one
      // interactive session; the existing session must be ended first.
      return {
        allow: false,
        code: "HOST_SINGLE_SESSION_IN_USE",
        message: "این میزبان تنها یک نشست تعاملی دارد؛ ابتدا نشست فعلی را ببندید",
      };
    }
    return { allow: true, sharedConsole: true };
  }

  if (facts.independentSessionSupport === "limited") {
    return {
      allow: false,
      code: "MULTI_USER_WORKER_UNAVAILABLE",
      message: "میزبان فقط نشست‌های مدیریتی محدود دارد و عامل نشست مستقل برای کاربران ندارد",
    };
  }

  // independentSessionSupport === "yes"
  const workerAvailable = facts.reportedCapabilities.includes("multi-session-worker");
  if (!workerAvailable) {
    return {
      allow: false,
      code: "MULTI_USER_WORKER_UNAVAILABLE",
      message: "میزبان RDS است اما عامل نشست مستقل برای اتصال هر کاربر را گزارش نکرده است",
    };
  }
  if (typeof facts.concurrentSessionCapacity === "number" && active.length >= facts.concurrentSessionCapacity) {
    return {
      allow: false,
      code: "HOST_CAPACITY_EXHAUSTED",
      message: "ظرفیت هم‌زمان میزبان پر است",
    };
  }
  if (otherOwner && facts.concurrentSessionCapacity === "unknown") {
    // RDS with an unreadable CAL count: permit, but never claim a number.
    return { allow: true, sharedConsole: false };
  }
  return { allow: true, sharedConsole: false };
}

export async function requireLinkedWindowsIdentity(
  db: Db,
  orgId: string,
  userId: string,
): Promise<WindowsIdentityRow> {
  const row = await db.query<WindowsIdentityRow>(
    `SELECT wi.id, wi.sid, wi.username, wi.domain, wi.provider, wi.disabled
       FROM windows_identities wi
       JOIN users u ON u.id = wi.user_id
      WHERE wi.org_id = $1 AND wi.user_id = $2 AND u.status = 'active'`,
    [orgId, userId],
  );
  const identity = row.rows[0];
  if (!identity) {
    throw forbidden("هیچ هویت ویندوزی به این حساب متصل نیست", "WINDOWS_IDENTITY_NOT_LINKED");
  }
  if (identity.disabled) {
    throw forbidden("هویت ویندوزی این حساب غیرفعال است", "WINDOWS_IDENTITY_DISABLED");
  }
  return identity;
}

function storedCapability(capabilities: unknown): HostCapability | null {
  const candidate = (capabilities as { hostCapability?: unknown } | null)?.hostCapability;
  if (!candidate) return null;
  const parsed = HostCapabilitySchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function reportedCapabilities(capabilities: unknown): string[] {
  const reported = (capabilities as { reported?: unknown } | null)?.reported;
  return Array.isArray(reported) ? reported.filter((entry): entry is string => typeof entry === "string") : [];
}

async function activeSessionsForHost(db: Db, hostId: string): Promise<AllocationSession[]> {
  const rows = await db.query<{ id: string; user_id: string; application_id: string; windows_sid: string | null }>(
    `SELECT id, user_id, application_id, windows_sid FROM sessions
      WHERE host_id=$1 AND status IN ('requested','launching','running','disconnected')`,
    [hostId],
  );
  return rows.rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    applicationId: row.application_id,
    windowsSid: row.windows_sid,
  }));
}

export interface BrokerCreateArgs {
  orgId: string;
  userId: string;
  userLabel: string;
  authSessionId: string;
  applicationId: string;
  ip: string;
  userAgent: string;
  monitorId?: unknown;
}

export interface BrokerCreateResult {
  session: SessionRow;
  token: string;
  expiresAt: Date;
  application: LaunchResult["application"];
  reused: boolean;
}

export async function createBrokerSession(
  db: Db,
  config: RuntimeConfig,
  hub: AgentHub,
  args: BrokerCreateArgs,
): Promise<BrokerCreateResult> {
  const identity = await requireLinkedWindowsIdentity(db, args.orgId, args.userId);
  const application = (
    await db.query<{ id: string; name: string; kind: "application" | "desktop"; host_id: string | null; enabled: boolean }>(
      "SELECT id, name, kind, host_id, enabled FROM applications WHERE id=$1 AND org_id=$2",
      [args.applicationId, args.orgId],
    )
  ).rows[0];
  if (!application || !application.enabled) throw notFound("برنامه یافت نشد");

  const host = await chooseHostForApplication(db, args.orgId, application, hub);
  if (!host) {
    throw conflict("هیچ میزبان آنلاینی برای این نشست وجود ندارد", "NO_HOST_AVAILABLE");
  }
  const hostRow = (
    await db.query<{ capabilities: unknown }>("SELECT capabilities FROM hosts WHERE id=$1 AND org_id=$2", [
      host.id,
      args.orgId,
    ])
  ).rows[0];
  if (!hostRow) throw notFound("میزبان یافت نشد");
  const capability = storedCapability(hostRow.capabilities);
  if (!capability) {
    throw conflict("قابلیت این میزبان هنوز گزارش نشده است؛ ابتدا آن را تازه کنید", "HOST_CAPABILITY_UNKNOWN");
  }
  const active = await activeSessionsForHost(db, host.id);
  const decision = evaluateAllocation({
    independentSessionSupport: capability.independentSessionSupport,
    concurrentSessionCapacity: capability.concurrentSessionCapacity,
    reportedCapabilities: reportedCapabilities(hostRow.capabilities),
    activeSessions: active,
    requesterUserId: args.userId,
    requesterSid: identity.sid,
    applicationId: application.id,
  });
  if (!decision.allow) throw conflict(decision.message, decision.code);

  if (decision.reuseSessionId) {
    const existing = await getSessionForUser(db, args.userId, decision.reuseSessionId);
    if (existing) {
      const token = issueSessionToken(config, existing.id, args.userId, args.authSessionId);
      return {
        session: existing,
        token: token.token,
        expiresAt: token.expiresAt,
        application: {
          id: application.id,
          name: application.name,
          kind: application.kind,
        } as LaunchResult["application"],
        reused: true,
      };
    }
  }

  let result: LaunchResult;
  try {
    result = await launchApplication(db, config, hub, {
      orgId: args.orgId,
      userId: args.userId,
      userLabel: args.userLabel,
      applicationId: args.applicationId,
      ip: args.ip,
      userAgent: args.userAgent,
      authSessionId: args.authSessionId,
      ...(args.monitorId !== undefined ? { monitorId: args.monitorId } : {}),
      windowsSid: identity.sid,
      forcedHostId: host.id,
      sessionMetadata: { interactive: true, sharedConsole: decision.sharedConsole },
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = (error as Error).message ?? "";
    if (code === "23505" || message.includes("sessions_shared_console_unique")) {
      // A concurrent duplicate insert for the same owner/application is a
      // duplicate login, not a cross-user collision: return the winner.
      const existing = (
        await db.query<{ id: string }>(
          `SELECT id FROM sessions WHERE user_id=$1 AND application_id=$2 AND host_id=$3
             AND status IN ('requested','launching','running','disconnected')
            ORDER BY created_at DESC LIMIT 1`,
          [args.userId, args.applicationId, host.id],
        )
      ).rows[0];
      if (existing) {
        const current = await getSessionForUser(db, args.userId, existing.id);
        if (current) {
          const token = issueSessionToken(config, current.id, args.userId, args.authSessionId);
          return {
            session: current,
            token: token.token,
            expiresAt: token.expiresAt,
            application: { id: application.id, name: application.name, kind: application.kind } as LaunchResult["application"],
            reused: true,
          };
        }
      }
      throw conflict("این میزبان تنها یک نشست تعاملی دارد و هم‌اکنون در اختیار کاربر دیگری است", "HOST_SINGLE_SESSION_IN_USE");
    }
    if (code === "INSTANCE_LIMIT") {
      const existing = (
        await db.query<{ id: string }>(
          `SELECT id FROM sessions WHERE user_id=$1 AND application_id=$2
             AND status IN ('requested','launching','running','disconnected')
            ORDER BY created_at DESC LIMIT 1`,
          [args.userId, args.applicationId],
        )
      ).rows[0];
      if (existing) {
        const current = await getSessionForUser(db, args.userId, existing.id);
        if (current) {
          const token = issueSessionToken(config, current.id, args.userId, args.authSessionId);
          return {
            session: current,
            token: token.token,
            expiresAt: token.expiresAt,
            application: {
              id: application.id,
              name: application.name,
              kind: application.kind,
            } as LaunchResult["application"],
            reused: true,
          };
        }
      }
    }
    throw error;
  }

  await db.query(
    `INSERT INTO session_workers (org_id, host_id, session_id, worker_key, state, heartbeat_at)
     VALUES ($1,$2,$3,$4,'active',now())
     ON CONFLICT (session_id) DO UPDATE SET state='active', ended_at=NULL, heartbeat_at=now()`,
    [
      args.orgId,
      host.id,
      result.session.id,
      // One worker row per session: the host+session key stays unique across
      // repeated sessions on the same host (the old host:type key collided
      // with the ended row of the previous session and returned 409).
      `${host.id}:${decision.sharedConsole ? "shared-console" : "session"}:${result.session.id}`,
    ],
  );
  await db.query(
    `INSERT INTO session_connections (session_id, user_id, kind, state, last_seen_at)
     VALUES ($1,$2,'owner','attached',now())
     ON CONFLICT (session_id, user_id, kind) WHERE state IN ('attached','reconnecting')
     DO UPDATE SET state='attached', detached_at=NULL, last_seen_at=now()`,
    [result.session.id, args.userId],
  );
  await recordAudit(db, {
    orgId: args.orgId,
    category: "session",
    actorType: "user",
    actorId: args.userId,
    actorLabel: args.userLabel,
    action: "session.broker_allocated",
    objectType: "session",
    objectId: result.session.id,
    ip: args.ip,
    userAgent: args.userAgent,
    detail: {
      hostId: host.id,
      applicationId: application.id,
      windowsSid: identity.sid,
      sharedConsole: decision.sharedConsole,
      hostSupport: capability.independentSessionSupport,
    },
  });
  return {
    session: result.session,
    token: result.sessionToken,
    expiresAt: result.sessionTokenExpiresAt,
    application: result.application,
    reused: false,
  };
}

export async function listBrokerSessions(
  db: Db,
  orgId: string,
  userId: string,
): Promise<Array<SessionRow & { application_name: string; application_kind: string; host_name: string }>> {
  const identity = await requireLinkedWindowsIdentity(db, orgId, userId);
  const rows = await db.query<SessionRow & { application_name: string; application_kind: string; host_name: string }>(
    `SELECT s.id, s.org_id, s.user_id, s.application_id, s.host_id, s.status, s.jti, s.pid, s.client_ip, s.user_agent,
            s.created_at, s.connected_at, s.last_heartbeat_at, s.ended_at, s.end_reason, s.metadata, s.windows_sid,
            a.name AS application_name, a.kind AS application_kind, h.name AS host_name
       FROM sessions s
       JOIN applications a ON a.id=s.application_id
       JOIN hosts h ON h.id=s.host_id
      WHERE s.org_id=$1 AND s.user_id=$2 AND s.windows_sid=$3
      ORDER BY s.created_at DESC`,
    [orgId, userId, identity.sid],
  );
  return rows.rows;
}

async function requireOwnedSession(
  db: Db,
  orgId: string,
  userId: string,
  sessionId: string,
): Promise<{ session: SessionRow; identity: WindowsIdentityRow }> {
  const identity = await requireLinkedWindowsIdentity(db, orgId, userId);
  const session = await getSessionForUser(db, userId, sessionId);
  if (!session || session.org_id !== orgId) throw notFound("نشست یافت نشد");
  if (session.windows_sid && session.windows_sid.toUpperCase() !== identity.sid.toUpperCase()) {
    // The DB owner_id already matched; a SID mismatch means the identity link
    // changed under a live session. Refuse instead of crossing ownership.
    throw forbidden("این نشست به هویت ویندوزی دیگری تعلق دارد", "SESSION_OWNERSHIP_MISMATCH");
  }
  return { session, identity };
}

export async function attachBrokerSession(
  db: Db,
  config: RuntimeConfig,
  hub: AgentHub,
  args: { orgId: string; userId: string; sessionId: string; authSessionId: string; ip: string; userAgent: string },
): Promise<{ session: SessionRow; token: string; expiresAt: Date }> {
  await requireOwnedSession(db, args.orgId, args.userId, args.sessionId);
  const result = await reconnectSession(db, config, hub, args.userId, args.sessionId, args.authSessionId);
  await db.query(
    `INSERT INTO session_connections (session_id, user_id, kind, state, last_seen_at)
     VALUES ($1,$2,'owner','attached',now())
     ON CONFLICT (session_id, user_id, kind) WHERE state IN ('attached','reconnecting')
     DO UPDATE SET state='attached', detached_at=NULL, last_seen_at=now()`,
    [args.sessionId, args.userId],
  );
  await recordAudit(db, {
    orgId: args.orgId,
    category: "session",
    actorType: "user",
    actorId: args.userId,
    actorLabel: args.userId,
    action: "session.broker_attached",
    objectType: "session",
    objectId: args.sessionId,
    ip: args.ip,
    userAgent: args.userAgent,
  });
  return result;
}

export async function detachBrokerSession(
  db: Db,
  args: { orgId: string; userId: string; sessionId: string; ip: string; userAgent: string },
): Promise<{ ok: true; session: SessionRow }> {
  const { session } = await requireOwnedSession(db, args.orgId, args.userId, args.sessionId);
  await db.query(
    `UPDATE session_connections SET state='detached', detached_at=now()
      WHERE session_id=$1 AND user_id=$2 AND state IN ('attached','reconnecting')`,
    [args.sessionId, args.userId],
  );
  await recordAudit(db, {
    orgId: args.orgId,
    category: "session",
    actorType: "user",
    actorId: args.userId,
    actorLabel: args.userId,
    action: "session.broker_detached",
    objectType: "session",
    objectId: args.sessionId,
    ip: args.ip,
    userAgent: args.userAgent,
  });
  return { ok: true, session };
}

export async function disconnectBrokerSession(
  db: Db,
  args: { orgId: string; userId: string; sessionId: string; ip: string; userAgent: string },
): Promise<{ session: SessionRow }> {
  const { session } = await requireOwnedSession(db, args.orgId, args.userId, args.sessionId);
  if (!["launching", "running"].includes(session.status)) {
    throw conflict("این نشست در وضعیت قابل قطع نیست", "SESSION_NOT_ACTIVE");
  }
  const updated = await db.query<SessionRow>(
    `UPDATE sessions SET status='disconnected' WHERE id=$1 AND status IN ('launching','running') RETURNING *`,
    [args.sessionId],
  );
  await db.query(
    `UPDATE session_connections SET state='closed' WHERE session_id=$1 AND user_id=$2 AND state IN ('attached','reconnecting')`,
    [args.sessionId, args.userId],
  );
  await recordAudit(db, {
    orgId: args.orgId,
    category: "session",
    actorType: "user",
    actorId: args.userId,
    actorLabel: args.userId,
    action: "session.broker_disconnected",
    objectType: "session",
    objectId: args.sessionId,
    ip: args.ip,
    userAgent: args.userAgent,
  });
  return { session: updated.rows[0] ?? session };
}

export async function logoffBrokerSession(
  db: Db,
  hub: AgentHub,
  args: { orgId: string; userId: string; userLabel: string; sessionId: string; ip: string; userAgent: string },
): Promise<{ ok: true }> {
  await requireOwnedSession(db, args.orgId, args.userId, args.sessionId);
  await terminateSession(db, hub, args.sessionId, "user_logoff", {
    type: "user",
    id: args.userId,
    label: args.userLabel,
  });
  await db.query(
    `UPDATE session_workers SET state='ended', ended_at=now() WHERE session_id=$1`,
    [args.sessionId],
  );
  await db.query(
    `UPDATE session_connections SET state='closed' WHERE session_id=$1 AND state IN ('attached','reconnecting')`,
    [args.sessionId],
  );
  await recordAudit(db, {
    orgId: args.orgId,
    category: "session",
    actorType: "user",
    actorId: args.userId,
    actorLabel: args.userLabel,
    action: "session.broker_logoff",
    objectType: "session",
    objectId: args.sessionId,
    ip: args.ip,
    userAgent: args.userAgent,
  });
  return { ok: true };
}

export interface HostCapacityView {
  hostId: string;
  capability: HostCapability | null;
  activeSessions: number;
  independentSessionSupport: HostCapability["independentSessionSupport"] | "unknown";
  concurrentSessionCapacity: number | "unknown";
  canCreateForRequester: boolean;
  reason: string | null;
}

export async function getHostCapacity(
  db: Db,
  orgId: string,
  userId: string,
  hostId: string,
): Promise<HostCapacityView> {
  const identity = await requireLinkedWindowsIdentity(db, orgId, userId);
  const hostRow = (
    await db.query<{ capabilities: unknown }>("SELECT capabilities FROM hosts WHERE id=$1 AND org_id=$2", [hostId, orgId])
  ).rows[0];
  if (!hostRow) throw notFound("میزبان یافت نشد");
  const capability = storedCapability(hostRow.capabilities);
  const active = await activeSessionsForHost(db, hostId);
  if (!capability) {
    return {
      hostId,
      capability: null,
      activeSessions: active.length,
      independentSessionSupport: "unknown",
      concurrentSessionCapacity: "unknown",
      canCreateForRequester: false,
      reason: "HOST_CAPABILITY_UNKNOWN",
    };
  }
  const decision = evaluateAllocation({
    independentSessionSupport: capability.independentSessionSupport,
    concurrentSessionCapacity: capability.concurrentSessionCapacity,
    reportedCapabilities: reportedCapabilities(hostRow.capabilities),
    activeSessions: active,
    requesterUserId: userId,
    requesterSid: identity.sid,
    applicationId: "00000000-0000-0000-0000-000000000000",
  });
  return {
    hostId,
    capability,
    activeSessions: active.length,
    independentSessionSupport: capability.independentSessionSupport,
    concurrentSessionCapacity: capability.concurrentSessionCapacity,
    canCreateForRequester: decision.allow,
    reason: decision.allow ? null : decision.code,
  };
}

/** Boot/recovery sweep: a worker with no heartbeat for 2 minutes is dead. */
export async function reconcileBrokerSessions(db: Db): Promise<{ deadWorkers: number; recoveredSessions: number }> {
  const dead = await db.query(
    `UPDATE session_workers SET state='dead', ended_at=now()
      WHERE state='active' AND heartbeat_at IS NOT NULL AND heartbeat_at < now() - interval '2 minutes'`,
  );
  const recovered = await db.query(
    `UPDATE sessions SET status='disconnected'
      WHERE status='running' AND id IN (SELECT session_id FROM session_workers WHERE state='dead')`,
  );
  return { deadWorkers: dead.rowCount ?? 0, recoveredSessions: recovered.rowCount ?? 0 };
}
