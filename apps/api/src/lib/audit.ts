import type { Db, Queryable } from "../db/index.js";

export interface AuditInput {
  orgId: string;
  category?: "audit" | "security" | "session" | "admin" | "file" | "print";
  severity?: "info" | "warning" | "critical";
  actorType?: "user" | "agent" | "system" | "anonymous";
  actorId?: string | null;
  actorLabel?: string;
  action: string;
  objectType?: string | null;
  objectId?: string | null;
  ip?: string;
  userAgent?: string;
  detail?: Record<string, unknown>;
}

export async function recordAudit(db: Queryable, input: AuditInput): Promise<void> {
  await db.query(
    `INSERT INTO audit_events
      (org_id, category, severity, actor_type, actor_id, actor_label, action, object_type, object_id, ip, user_agent, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      input.orgId,
      input.category ?? "audit",
      input.severity ?? "info",
      input.actorType ?? "user",
      input.actorId ?? null,
      input.actorLabel ?? "",
      input.action,
      input.objectType ?? null,
      input.objectId ?? null,
      input.ip ?? "",
      input.userAgent ?? "",
      JSON.stringify(input.detail ?? {}),
    ],
  );
}

export async function recordSessionEvent(
  db: Db,
  sessionId: string,
  type: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await db.query("INSERT INTO session_events (session_id, type, detail) VALUES ($1,$2,$3)", [
    sessionId,
    type,
    JSON.stringify(detail),
  ]);
}
