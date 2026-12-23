import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import type { Db, Queryable } from "../db/index.js";
import { withTransaction } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { signCompactToken, verifyCompactToken } from "../lib/crypto.js";
import { recordAudit, recordSessionEvent } from "../lib/audit.js";
import { conflict, forbidden, notFound } from "../lib/errors.js";

/**
 * P-011 / SES-007 — read-only session observation.
 *
 * Design invariants:
 * - An observer ticket is short-lived, signed, single-use and bound to the
 *   admin user, organization, HTTP auth session and target session.
 * - The observation window is capped independently of the connect ticket, and
 *   every start/end is persisted + audited. There is no hidden mode.
 * - Only the control plane issues tickets; the host agent is untouched and no
 *   observer message is ever forwarded to it.
 */

export const OBSERVER_PERMISSIONS = ["sessions.shadow", "sessions.manage"] as const;
export const MAX_OBSERVERS_PER_SESSION = 2;
export const OBSERVER_TICKET_TTL_SECONDS = 60;
export const OBSERVER_MAX_DURATION_SECONDS = 15 * 60;

export const ACTIVE_SESSION_STATUSES = ["launching", "running", "disconnected"] as const;

const OBSERVER_COLUMNS = `id, org_id, session_id, observer_user_id, auth_session_id, client_ip, user_agent,
  created_at, connected_at, consent_at, consent_by_user_id, expires_at, ended_at, end_reason`;

export interface ObserverRow {
  id: string;
  org_id: string;
  session_id: string;
  observer_user_id: string;
  auth_session_id: string | null;
  client_ip: string;
  user_agent: string;
  created_at: Date;
  connected_at: Date | null;
  consent_at: Date | null;
  consent_by_user_id: string | null;
  expires_at: Date;
  ended_at: Date | null;
  end_reason: string | null;
}

export interface ObserverActor {
  type: "admin" | "user" | "system";
  id?: string | null;
  label?: string;
}

export interface ObservableSession {
  id: string;
  org_id: string;
  status: string;
  user_id: string;
  application_id: string;
}

export interface ObserverUser {
  id: string;
  orgId: string;
  username: string;
  displayName: string;
}

export interface ObserverTicketInput {
  observerId: string;
  sessionId: string;
  observerUserId: string;
  orgId: string;
  authSessionId: string;
}

export interface ObserverTicketClaims {
  v: 1;
  typ: "observer";
  jti: string;
  sid: string;
  sub: string;
  org: string;
  asid: string;
  iat: number;
  exp: number;
}

export type ObserverTicketCheck =
  | { ok: true; claims: ObserverTicketClaims }
  | { ok: false; code: "invalid" | "expired" | "wrong_type" | "session_mismatch" | "missing_claims" };

export function canObserveSession(permissions: readonly string[]): boolean {
  // Observation is an interactive support action, not a read-only report:
  // sessions.manage holders (helpdesk/admin/security admin) get it; auditors
  // with only sessions.read do not. A deployment may grant sessions.shadow.
  return OBSERVER_PERMISSIONS.some((permission) => permissions.includes(permission));
}

export function observerSlotAvailable(activeCount: number, max = MAX_OBSERVERS_PER_SESSION): boolean {
  return Number.isInteger(activeCount) && activeCount >= 0 && activeCount < max;
}

export function observerExpiry(now = Date.now(), durationSeconds = OBSERVER_MAX_DURATION_SECONDS): Date {
  return new Date(now + durationSeconds * 1000);
}

function stringClaim(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  return typeof value === "string" ? value : "";
}

export function issueObserverTicket(
  privateKeyPem: string,
  input: ObserverTicketInput,
  options: { ttlSeconds?: number; now?: number } = {},
): { token: string; expiresAt: Date } {
  const now = options.now ?? Date.now();
  const ttlSeconds = options.ttlSeconds ?? OBSERVER_TICKET_TTL_SECONDS;
  const expiresAt = new Date(now + ttlSeconds * 1000);
  const claims: ObserverTicketClaims = {
    v: 1,
    typ: "observer",
    jti: input.observerId,
    sid: input.sessionId,
    sub: input.observerUserId,
    org: input.orgId,
    asid: input.authSessionId,
    iat: Math.floor(now / 1000),
    exp: Math.floor(expiresAt.getTime() / 1000),
  };
  return { token: signCompactToken({ ...claims }, privateKeyPem), expiresAt };
}

export function checkObserverTicket(
  token: string,
  publicKeyPem: string,
  sessionId: string,
  now = Date.now(),
): ObserverTicketCheck {
  const verified = verifyCompactToken(token, publicKeyPem, now);
  if (!verified.valid) {
    return { ok: false, code: verified.error === "expired" ? "expired" : "invalid" };
  }
  const payload = verified.payload;
  if (payload.typ !== "observer") return { ok: false, code: "wrong_type" };
  if (payload.sid !== sessionId) return { ok: false, code: "session_mismatch" };
  const jti = stringClaim(payload, "jti");
  const sub = stringClaim(payload, "sub");
  const org = stringClaim(payload, "org");
  const asid = stringClaim(payload, "asid");
  if (!jti || !sub || !org || !asid || payload.v !== 1) {
    return { ok: false, code: "missing_claims" };
  }
  return {
    ok: true,
    claims: {
      v: 1,
      typ: "observer",
      jti,
      sid: sessionId,
      sub,
      org,
      asid,
      iat: typeof payload.iat === "number" ? payload.iat : 0,
      exp: typeof payload.exp === "number" ? payload.exp : 0,
    },
  };
}

export async function createObserverSession(
  db: Db,
  config: RuntimeConfig,
  args: {
    session: ObservableSession;
    observer: ObserverUser;
    permissions: readonly string[];
    authSessionId: string;
    ip: string;
    userAgent: string;
    durationSeconds?: number;
    ticketTtlSeconds?: number;
  },
): Promise<{ observer: ObserverRow; ticket: string; ticketExpiresAt: Date }> {
  if (!canObserveSession(args.permissions)) {
    throw forbidden("مجوز مشاهده‌ی نشست لازم است", "PERMISSION_DENIED");
  }
  if (args.observer.orgId !== args.session.org_id) {
    // Never reveal that a session exists in another organization.
    throw notFound("نشست یافت نشد");
  }
  if (!(ACTIVE_SESSION_STATUSES as readonly string[]).includes(args.session.status)) {
    throw conflict("این نشست فعال نیست و قابل مشاهده نیست", "SESSION_NOT_ACTIVE");
  }

  const observerId = randomUUID();
  const durationSeconds = args.durationSeconds ?? OBSERVER_MAX_DURATION_SECONDS;
  const ticketTtlSeconds = args.ticketTtlSeconds ?? OBSERVER_TICKET_TTL_SECONDS;
  const observeUntil = observerExpiry(Date.now(), durationSeconds);

  const created = await withTransaction(db, async (client) => {
    // Serialize slot allocation per session. Two concurrent observers must not
    // both observe count < max and create one observer too many.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`observer:${args.session.id}`]);
    const active = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM session_observers
        WHERE session_id=$1 AND ended_at IS NULL AND expires_at > now()`,
      [args.session.id],
    );
    if (!observerSlotAvailable(Number(active.rows[0]?.count ?? 0))) {
      throw conflict("حداکثر تعداد ناظر هم‌زمان این نشست باز است", "OBSERVER_LIMIT");
    }
    const inserted = await client.query<ObserverRow>(
      `INSERT INTO session_observers
         (id, org_id, session_id, observer_user_id, auth_session_id, client_ip, user_agent, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING ${OBSERVER_COLUMNS}`,
      [
        observerId,
        args.session.org_id,
        args.session.id,
        args.observer.id,
        args.authSessionId,
        args.ip.slice(0, 200),
        args.userAgent.slice(0, 500),
        observeUntil,
      ],
    );
    return inserted.rows[0]!;
  });

  const ticket = issueObserverTicket(
    config.controlKeys.privateKeyPem,
    {
      observerId: created.id,
      sessionId: created.session_id,
      observerUserId: created.observer_user_id,
      orgId: created.org_id,
      authSessionId: args.authSessionId,
    },
    { ttlSeconds: ticketTtlSeconds },
  );

  await recordAudit(db, {
    orgId: created.org_id,
    category: "session",
    actorType: "user",
    actorId: args.observer.id,
    actorLabel: args.observer.username,
    action: "session.shadow_requested",
    objectType: "session",
    objectId: created.session_id,
    ip: args.ip,
    userAgent: args.userAgent,
    detail: {
      observerId: created.id,
      observerUserId: created.observer_user_id,
      observeUntil: created.expires_at.toISOString(),
      readOnly: true,
    },
  });
  await recordSessionEvent(db, created.session_id, "shadow_requested", {
    observerId: created.id,
    observerUserId: created.observer_user_id,
    observeUntil: created.expires_at.toISOString(),
  });

  return { observer: created, ticket: ticket.token, ticketExpiresAt: ticket.expiresAt };
}

/** A connected but not yet consented observer; frames must not be attached. */
export async function getPendingObserver(
  db: Queryable,
  observerId: string,
  sessionId: string,
): Promise<ObserverRow | null> {
  const row = await db.query<ObserverRow>(
    `SELECT ${OBSERVER_COLUMNS} FROM session_observers
      WHERE id=$1 AND session_id=$2 AND connected_at IS NOT NULL
        AND consent_at IS NULL AND ended_at IS NULL AND expires_at > now()
      LIMIT 1`,
    [observerId, sessionId],
  );
  return row.rows[0] ?? null;
}

/**
 * Records the owner's explicit approval. The conditional update makes a
 * concurrent deny/expiry win exactly once; a null result means the request is
 * no longer pending and must not attach a socket.
 */
export async function approveObserverConsent(
  db: Queryable,
  args: { observerId: string; sessionId: string; ownerUserId: string },
): Promise<ObserverRow | null> {
  const row = (
    await db.query<ObserverRow>(
      `UPDATE session_observers
          SET consent_at=now(), consent_by_user_id=$3
        WHERE id=$1 AND session_id=$2 AND connected_at IS NOT NULL
          AND consent_at IS NULL AND ended_at IS NULL AND expires_at > now()
        RETURNING ${OBSERVER_COLUMNS}`,
      [args.observerId, args.sessionId, args.ownerUserId],
    )
  ).rows[0];
  if (!row) return null;
  await recordAudit(db, {
    orgId: row.org_id,
    category: "session",
    actorType: "user",
    actorId: args.ownerUserId,
    actorLabel: "",
    action: "session.shadow_approved",
    objectType: "session",
    objectId: row.session_id,
    detail: { observerId: row.id, observerUserId: row.observer_user_id },
  });
  return row;
}

/**
 * Atomically consumes the one-time ticket. A replayed ticket finds
 * connected_at already set and is rejected, so one grant cannot attach two
 * browser sockets.
 */
export async function markObserverConnected(
  db: Db,
  args: { observerId: string; sessionId: string; observerUserId: string; orgId: string },
): Promise<ObserverRow | null> {
  const updated = await db.query<ObserverRow>(
    `UPDATE session_observers SET connected_at=now()
      WHERE id=$1 AND session_id=$2 AND observer_user_id=$3 AND org_id=$4
        AND connected_at IS NULL AND ended_at IS NULL AND expires_at > now()
      RETURNING ${OBSERVER_COLUMNS}`,
    [args.observerId, args.sessionId, args.observerUserId, args.orgId],
  );
  return updated.rows[0] ?? null;
}

export async function recordObserverConnected(db: Db, observer: ObserverRow, observerLabel: string): Promise<void> {
  await recordAudit(db, {
    orgId: observer.org_id,
    category: "session",
    actorType: "user",
    actorId: observer.observer_user_id,
    actorLabel: observerLabel,
    action: "session.shadow_started",
    objectType: "session",
    objectId: observer.session_id,
    ip: observer.client_ip,
    userAgent: observer.user_agent,
    detail: { observerId: observer.id, expiresAt: observer.expires_at.toISOString(), readOnly: true },
  });
  await recordSessionEvent(db, observer.session_id, "shadow_started", {
    observerId: observer.id,
    observerUserId: observer.observer_user_id,
    expiresAt: observer.expires_at.toISOString(),
  });
}

/**
 * Ends one grant exactly once and audits the transition. Safe to call from the
 * DELETE route, the expiry timer and the socket close handler.
 */
export async function endObserver(
  db: Db,
  observerId: string,
  reason: string,
  actor: ObserverActor = { type: "system" },
): Promise<ObserverRow | null> {
  const boundedReason = reason.slice(0, 120) || "observer_ended";
  const row = (
    await db.query<ObserverRow>(
      `UPDATE session_observers SET ended_at=now(), end_reason=$2
        WHERE id=$1 AND ended_at IS NULL
        RETURNING ${OBSERVER_COLUMNS}`,
      [observerId, boundedReason],
    )
  ).rows[0];
  if (!row) return null;

  await recordAudit(db, {
    orgId: row.org_id,
    category: "session",
    severity: boundedReason === "permission_revoked" ? "warning" : "info",
    actorType: actor.type === "system" ? "system" : "user",
    actorId: actor.id ?? null,
    actorLabel: actor.label ?? "",
    action: boundedReason === "expired" ? "session.shadow_expired" : "session.shadow_ended",
    objectType: "session",
    objectId: row.session_id,
    detail: {
      observerId: row.id,
      observerUserId: row.observer_user_id,
      reason: boundedReason,
      connected: Boolean(row.connected_at),
    },
  });
  await recordSessionEvent(db, row.session_id, "shadow_ended", {
    observerId: row.id,
    reason: boundedReason,
  });
  return row;
}

/** Ends every grant the requesting admin holds on this session. */
export async function endObserversForAdmin(
  db: Db,
  sessionId: string,
  observerUserId: string,
  reason: string,
  actor: ObserverActor,
): Promise<number> {
  const rows = await db.query<{ id: string }>(
    `SELECT id FROM session_observers
      WHERE session_id=$1 AND observer_user_id=$2 AND ended_at IS NULL AND expires_at > now()`,
    [sessionId, observerUserId],
  );
  let ended = 0;
  for (const row of rows.rows) {
    const result = await endObserver(db, row.id, reason, actor);
    if (!result) continue;
    ended++;
    closeObserver(row.id, 4000, reason);
  }
  return ended;
}

/**
 * Ends every grant on a session, connected or not. Used when the session ends
 * or the last owner socket leaves, so an observer can never watch an
 * unattended session and stale rows do not wait for the sweep.
 */
export async function endObserversForSession(db: Db, sessionId: string, reason: string): Promise<number> {
  const rows = await db.query<{ id: string }>(
    "SELECT id FROM session_observers WHERE session_id=$1 AND ended_at IS NULL",
    [sessionId],
  );
  let ended = 0;
  for (const row of rows.rows) {
    if (!(await endObserver(db, row.id, reason))) continue;
    ended++;
    closeObserver(row.id, 4000, reason);
  }
  return ended;
}

/** Sweeps grants that were never connected or exceeded their window. */
export async function expireObservers(db: Db): Promise<number> {
  const rows = await db.query<{ id: string }>(
    "SELECT id FROM session_observers WHERE ended_at IS NULL AND expires_at <= now() LIMIT 100",
  );
  let expired = 0;
  for (const row of rows.rows) {
    if (!(await endObserver(db, row.id, "expired", { type: "system" }))) continue;
    expired++;
    closeObserver(row.id, 4008, "observer_expired");
  }
  return expired;
}

export interface LiveObserverSocket {
  id: string;
  sessionId: string;
  orgId: string;
  observerUserId: string;
  expiresAt: number;
  socket: WebSocket;
}

/**
 * Process-local registry used to target a single observer socket (explicit
 * end) and to distinguish owners from observers in the hub's shared fan-out.
 * A multi-instance control plane needs a shared broker; that boundary is the
 * same documented one as the existing AgentHub.
 */
const liveObservers = new Map<string, LiveObserverSocket>();
const observerSockets = new WeakSet<WebSocket>();
const consentTimers = new Map<string, NodeJS.Timeout>();

/** Server messages a read-only observer may receive from the shared fan-out. */
export function observerMayReceiveServerMessage(type: unknown): boolean {
  return (
    type === "status" ||
    type === "cursor" ||
    type === "windowState" ||
    type === "metrics" ||
    type === "display" ||
    type === "error"
  );
}

export function isObserverSocket(socket: WebSocket): boolean {
  return observerSockets.has(socket);
}

export function registerObserverSocket(entry: LiveObserverSocket): void {
  liveObservers.set(entry.id, entry);
  observerSockets.add(entry.socket);
}

export function unregisterObserverSocket(observerId: string, socket?: WebSocket): void {
  const entry = liveObservers.get(observerId);
  if (entry && (!socket || entry.socket === socket)) liveObservers.delete(observerId);
  clearObserverConsentTimer(observerId);
}

export function registerObserverConsentTimer(observerId: string, timer: NodeJS.Timeout): void {
  const previous = consentTimers.get(observerId);
  if (previous) clearTimeout(previous);
  consentTimers.set(observerId, timer);
}

export function clearObserverConsentTimer(observerId: string): void {
  const timer = consentTimers.get(observerId);
  if (timer) clearTimeout(timer);
  consentTimers.delete(observerId);
}

export function getLiveObserverSocket(observerId: string): WebSocket | null {
  return liveObservers.get(observerId)?.socket ?? null;
}

export function liveObserverCount(sessionId: string): number {
  let count = 0;
  for (const entry of liveObservers.values()) if (entry.sessionId === sessionId) count++;
  return count;
}

export function closeObserver(observerId: string, code = 4000, reason = "observer_ended"): boolean {
  const entry = liveObservers.get(observerId);
  if (!entry) return false;
  try {
    entry.socket.close(code, reason);
  } catch {
    /* already closing */
  }
  return true;
}

/**
 * No hidden monitoring: when the last owner socket leaves, observers cannot
 * keep watching an unattended session. The close handler persists the end.
 */
export function closeObserversForSession(sessionId: string, code = 4000, reason = "owner_disconnected"): number {
  let closed = 0;
  for (const entry of liveObservers.values()) {
    if (entry.sessionId !== sessionId) continue;
    try {
      entry.socket.close(code, reason);
      closed++;
    } catch {
      /* already closing */
    }
  }
  return closed;
}
