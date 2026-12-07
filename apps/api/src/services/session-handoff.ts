import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "./agent-hub.js";
import { randomToken, sha256Hex } from "../lib/crypto.js";
import { recordAudit } from "../lib/audit.js";
import { ApiError, notFound } from "../lib/errors.js";
import { getSessionForUser, reconnectSession } from "./sessions.js";

/** A handoff token is a pointer, never a login: the phone must already have a
 *  normal authenticated session with MFA/passkeys/OIDC/LDAP applied. */
export const HANDOFF_TOKEN_PREFIX = "nph1.";
export const HANDOFF_TTL_SECONDS = 120;

/** Deliberately identical for used, expired, unknown and wrong-user tokens. */
const INVALID_HANDOFF_MESSAGE = "پیوند انتقال نشست معتبر نیست";

const ACTIVE_SESSION_STATUSES = new Set(["launching", "running", "disconnected"]);

export interface HandoffMintResult {
  url: string;
  expiresAt: Date;
}

export interface HandoffRedeemResult {
  sessionId: string;
  wsToken: string;
  expiresAt: Date;
}

export function createHandoffToken(): string {
  return `${HANDOFF_TOKEN_PREFIX}${randomToken(32)}`;
}

export function hashHandoffToken(token: string): string {
  return sha256Hex(token);
}

/** The token lives in the fragment, so it is not sent in the request line,
 *  query string, Referer or proxy logs. */
export function buildHandoffUrl(publicOrigin: string, token: string): string {
  return `${publicOrigin.replace(/\/+$/, "")}/handoff#${token}`;
}

export async function mintSessionHandoff(
  db: Db,
  config: RuntimeConfig,
  args: {
    orgId: string;
    userId: string;
    userLabel: string;
    sessionId: string;
    ip: string;
    userAgent: string;
  },
): Promise<HandoffMintResult> {
  const session = await getSessionForUser(db, args.userId, args.sessionId);
  if (!session || session.org_id !== args.orgId || !ACTIVE_SESSION_STATUSES.has(session.status)) {
    throw notFound("نشست یافت نشد");
  }
  if (config.isProduction && !config.PUBLIC_ORIGIN.startsWith("https://")) {
    throw new ApiError(500, "HANDOFF_HTTPS_REQUIRED", "انتقال نشست در محیط تولید به HTTPS نیاز دارد");
  }
  // A new QR supersedes any previously minted, unused code for this session.
  // This does not touch an already redeemed row.
  await db.query(
    `UPDATE session_handoffs SET used_at=now()
      WHERE session_id=$1 AND user_id=$2 AND used_at IS NULL`,
    [session.id, args.userId],
  );
  const token = createHandoffToken();
  const expiresAt = new Date(Date.now() + HANDOFF_TTL_SECONDS * 1000);
  await db.query(
    `INSERT INTO session_handoffs
       (org_id, session_id, user_id, token_hash, expires_at, created_ip, created_user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [session.org_id, session.id, args.userId, hashHandoffToken(token), expiresAt, args.ip, args.userAgent],
  );
  // Never audit or log the token or its hash.
  await recordAudit(db, {
    orgId: session.org_id,
    category: "session",
    actorType: "user",
    actorId: args.userId,
    actorLabel: args.userLabel,
    action: "session.handoff_created",
    objectType: "session",
    objectId: session.id,
    ip: args.ip,
    userAgent: args.userAgent,
    detail: { expiresAt: expiresAt.toISOString() },
  });
  return { url: buildHandoffUrl(config.PUBLIC_ORIGIN, token), expiresAt };
}

export async function redeemSessionHandoff(
  db: Db,
  config: RuntimeConfig,
  hub: AgentHub,
  args: {
    orgId: string;
    userId: string;
    userLabel: string;
    token: string;
    authSessionId: string;
    ip: string;
    userAgent: string;
  },
): Promise<HandoffRedeemResult> {
  const reject = async (reason: string, objectId: string | null = null): Promise<void> => {
    await recordAudit(db, {
      orgId: args.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: args.userId,
      actorLabel: args.userLabel,
      action: "session.handoff_rejected",
      objectType: "session",
      objectId,
      ip: args.ip,
      userAgent: args.userAgent,
      detail: { reason },
    });
  };

  if (!args.token.startsWith(HANDOFF_TOKEN_PREFIX)) {
    await reject("invalid_or_expired");
    throw notFound(INVALID_HANDOFF_MESSAGE);
  }

  // Atomic single use. A wrong user, a used token and an expired token all
  // consume nothing and produce the same response.
  const consumed = await db.query<{ session_id: string; org_id: string }>(
    `UPDATE session_handoffs
        SET used_at = now(), redeemed_ip = $3, redeemed_user_agent = $4
      WHERE token_hash = $1 AND user_id = $2 AND org_id = $5
        AND used_at IS NULL AND expires_at > now()
      RETURNING session_id, org_id`,
    [hashHandoffToken(args.token), args.userId, args.ip, args.userAgent, args.orgId],
  );
  const handoff = consumed.rows[0];
  if (!handoff) {
    await reject("invalid_or_expired");
    throw notFound(INVALID_HANDOFF_MESSAGE);
  }

  try {
    // Policy re-evaluation stays in reconnectSession: assignment, schedule,
    // working hours, session status and host availability.
    const result = await reconnectSession(db, config, hub, args.userId, handoff.session_id, args.authSessionId);
    await recordAudit(db, {
      orgId: handoff.org_id,
      category: "session",
      actorType: "user",
      actorId: args.userId,
      actorLabel: args.userLabel,
      action: "session.handoff_redeemed",
      objectType: "session",
      objectId: result.session.id,
      ip: args.ip,
      userAgent: args.userAgent,
    });
    return { sessionId: result.session.id, wsToken: result.token, expiresAt: result.expiresAt };
  } catch (error) {
    // The token is already burned here: if policy now rejects the reconnect,
    // the user must mint a fresh handoff. Never restore used_at.
    await reject(error instanceof ApiError ? error.code : "RECONNECT_FAILED", handoff.session_id);
    throw error;
  }
}
