import {
  isWithinWorkingWindows,
  type WorkingWindow,
  type WorkingWindowDecision,
  type WorkingWindowPrincipal,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import { recordAudit } from "../lib/audit.js";
import { badRequest, notFound } from "../lib/errors.js";

export interface WorkingWindowRow extends WorkingWindow {
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const WINDOW_COLUMNS = `id, principal_type, principal_id, days, start_time, end_time, timezone, enabled, created_at, updated_at`;

interface RawWindowRow {
  id: string;
  principal_type: WorkingWindowPrincipal;
  principal_id: string | null;
  days: number[];
  start_time: string;
  end_time: string;
  timezone: string;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
}

function toRow(row: RawWindowRow): WorkingWindowRow {
  return {
    id: row.id,
    principalType: row.principal_type,
    principalId: row.principal_id,
    days: row.days.map(Number),
    start: row.start_time,
    end: row.end_time,
    timezone: row.timezone,
    enabled: row.enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface WorkingWindowInput {
  principalType: WorkingWindowPrincipal;
  principalId: string | null;
  days: number[];
  start: string;
  end: string;
  timezone: string;
  enabled: boolean;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Validate a window before it is stored. Everything here is enforced on the
 *  server; the admin form is only a convenience. */
export async function assertValidWindow(db: Db, orgId: string, input: WorkingWindowInput): Promise<void> {
  if (input.principalType === "organization") {
    if (input.principalId) throw badRequest("پنجره‌ی سازمانی نباید شناسه‌ی کاربر یا گروه داشته باشد");
  } else if (!input.principalId) {
    throw badRequest("شناسه‌ی کاربر یا گروه الزامی است");
  }
  if (!TIME_PATTERN.test(input.start) || !TIME_PATTERN.test(input.end)) {
    throw badRequest("زمان شروع و پایان باید به قالب HH:MM باشد");
  }
  const days = [...new Set(input.days.map(Number))].sort((a, b) => a - b);
  if (days.length === 0 || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw badRequest("روزهای هفته باید بین ۰ (یکشنبه) و ۶ (شنبه) باشند");
  }
  try {
    // Throws RangeError for an unknown IANA timezone. Fail closed on write so a
    // typo cannot silently disable the restriction at evaluation time.
    new Intl.DateTimeFormat("en-US", { timeZone: input.timezone }).format(new Date());
  } catch {
    throw badRequest("منطقه‌ی زمانی معتبر نیست");
  }
  if (input.principalType === "user" && input.principalId) {
    const user = await db.query("SELECT 1 FROM users WHERE id=$1 AND org_id=$2", [input.principalId, orgId]);
    if (!user.rows[0]) throw notFound("کاربر یافت نشد");
  }
  if (input.principalType === "group" && input.principalId) {
    const group = await db.query("SELECT 1 FROM groups WHERE id=$1 AND org_id=$2", [input.principalId, orgId]);
    if (!group.rows[0]) throw notFound("گروه یافت نشد");
  }
}

export async function listWorkingWindows(db: Db, orgId: string): Promise<WorkingWindowRow[]> {
  const rows = await db.query<RawWindowRow>(
    `SELECT ${WINDOW_COLUMNS} FROM access_windows WHERE org_id=$1 ORDER BY principal_type, created_at`,
    [orgId],
  );
  return rows.rows.map(toRow);
}

/**
 * Load only the windows that apply to this subject, and only enabled ones.
 * Scoping happens in SQL so a window for another organization or an unrelated
 * user can never influence the decision.
 */
export async function loadWorkingWindows(db: Db, orgId: string, userId: string): Promise<WorkingWindow[]> {
  const rows = await db.query<RawWindowRow>(
    `SELECT ${WINDOW_COLUMNS}
       FROM access_windows
      WHERE org_id=$1 AND enabled=true
        AND (
          principal_type='organization'
          OR (principal_type='user' AND principal_id=$2)
          OR (principal_type='group' AND principal_id IN (
            SELECT group_id FROM group_members WHERE user_id=$2
          ))
        )
      ORDER BY principal_type, created_at`,
    [orgId, userId],
  );
  return rows.rows.map(toRow);
}

export async function evaluateWorkingHours(
  db: Db,
  orgId: string,
  userId: string,
  now = new Date(),
): Promise<WorkingWindowDecision> {
  return isWithinWorkingWindows(await loadWorkingWindows(db, orgId, userId), now);
}

export async function createWorkingWindow(
  db: Db,
  orgId: string,
  input: WorkingWindowInput,
  actor: { id: string; label: string },
): Promise<WorkingWindowRow> {
  await assertValidWindow(db, orgId, input);
  const inserted = await db.query<RawWindowRow>(
    `INSERT INTO access_windows
       (org_id, principal_type, principal_id, days, start_time, end_time, timezone, enabled, created_by)
     VALUES ($1,$2,$3,$4::smallint[],$5,$6,$7,$8,$9)
     RETURNING ${WINDOW_COLUMNS}`,
    [
      orgId,
      input.principalType,
      input.principalId,
      [...new Set(input.days.map(Number))].sort((a, b) => a - b),
      input.start,
      input.end,
      input.timezone,
      input.enabled,
      actor.id,
    ],
  );
  const row = toRow(inserted.rows[0]!);
  await recordAudit(db, {
    orgId,
    category: "security",
    severity: "info",
    actorType: "user",
    actorId: actor.id,
    actorLabel: actor.label,
    action: "security.working_hours_created",
    objectType: "access_window",
    objectId: row.id,
    detail: { principalType: row.principalType, principalId: row.principalId, start: row.start, end: row.end, timezone: row.timezone, days: row.days },
  });
  return row;
}

export async function updateWorkingWindow(
  db: Db,
  orgId: string,
  windowId: string,
  input: WorkingWindowInput,
  actor: { id: string; label: string },
): Promise<WorkingWindowRow> {
  await assertValidWindow(db, orgId, input);
  const updated = await db.query<RawWindowRow>(
    `UPDATE access_windows
        SET principal_type=$3, principal_id=$4, days=$5::smallint[], start_time=$6,
            end_time=$7, timezone=$8, enabled=$9, updated_at=now()
      WHERE id=$1 AND org_id=$2
      RETURNING ${WINDOW_COLUMNS}`,
    [
      windowId,
      orgId,
      input.principalType,
      input.principalId,
      [...new Set(input.days.map(Number))].sort((a, b) => a - b),
      input.start,
      input.end,
      input.timezone,
      input.enabled,
    ],
  );
  const row = updated.rows[0];
  if (!row) throw notFound("پنجره‌ی زمانی یافت نشد");
  const mapped = toRow(row);
  await recordAudit(db, {
    orgId,
    category: "security",
    severity: "info",
    actorType: "user",
    actorId: actor.id,
    actorLabel: actor.label,
    action: "security.working_hours_updated",
    objectType: "access_window",
    objectId: mapped.id,
    detail: { principalType: mapped.principalType, principalId: mapped.principalId, start: mapped.start, end: mapped.end, timezone: mapped.timezone, days: mapped.days, enabled: mapped.enabled },
  });
  return mapped;
}

export async function deleteWorkingWindow(
  db: Db,
  orgId: string,
  windowId: string,
  actor: { id: string; label: string },
): Promise<void> {
  const deleted = await db.query<{ id: string }>(
    "DELETE FROM access_windows WHERE id=$1 AND org_id=$2 RETURNING id",
    [windowId, orgId],
  );
  if (!deleted.rows[0]) throw notFound("پنجره‌ی زمانی یافت نشد");
  await recordAudit(db, {
    orgId,
    category: "security",
    severity: "info",
    actorType: "user",
    actorId: actor.id,
    actorLabel: actor.label,
    action: "security.working_hours_deleted",
    objectType: "access_window",
    objectId: windowId,
    detail: {},
  });
}
