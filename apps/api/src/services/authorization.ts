import type { Db } from "../db/index.js";
import {
  DEFAULT_APPLICATION_POLICY,
  evaluateApplicationAccess,
  isWithinWorkingWindows,
  mergePolicy,
  type AccessAssignment,
  type AccessDecision,
  type AccessSchedule,
  type ApplicationPolicy,
} from "@netplus/shared";
import { forbidden, notFound } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { loadWorkingWindows } from "./working-hours.js";

export interface ApplicationRow {
  id: string;
  org_id: string;
  name: string;
  description: string;
  kind: "application" | "desktop";
  executable_path: string;
  arguments: string;
  working_directory: string;
  environment: Record<string, string>;
  icon: string;
  category: string;
  host_id: string | null;
  desktop_user_id: string | null;
  enabled: boolean;
  instance_limit: number;
  session_timeout_seconds: number;
  idle_timeout_seconds: number;
  reuse_sessions: boolean;
  policy: Partial<ApplicationPolicy>;
  schedule: AccessSchedule | null;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

const APP_COLUMNS = `id, org_id, name, description, kind, executable_path, arguments, working_directory,
  environment, icon, category, host_id, desktop_user_id, enabled, instance_limit, session_timeout_seconds,
  idle_timeout_seconds, reuse_sessions, policy, schedule, created_at, updated_at, deleted_at`;

export async function getApplication(db: Db, orgId: string, applicationId: string): Promise<ApplicationRow | null> {
  const row = await db.query<ApplicationRow>(
    `SELECT ${APP_COLUMNS} FROM applications WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
    [applicationId, orgId],
  );
  return row.rows[0] ?? null;
}

export async function getAssignmentsForApplication(db: Db, orgId: string, applicationId: string): Promise<AccessAssignment[]> {
  const rows = await db.query<{
    id: string;
    application_id: string;
    principal_type: "user" | "group";
    principal_id: string;
    effect: "allow" | "deny";
    enabled: boolean;
    policy_overrides: Partial<ApplicationPolicy>;
  }>(
    `SELECT id, application_id, principal_type, principal_id, effect, enabled, policy_overrides
       FROM application_assignments WHERE org_id = $1 AND application_id = $2`,
    [orgId, applicationId],
  );
  return rows.rows.map((r) => ({
    id: r.id,
    applicationId: r.application_id,
    principalType: r.principal_type,
    principalId: r.principal_id,
    effect: r.effect,
    enabled: r.enabled,
    policyOverrides: r.policy_overrides,
  }));
}

export async function getUserGroupIds(db: Db, userId: string): Promise<string[]> {
  const rows = await db.query<{ group_id: string }>("SELECT group_id FROM group_members WHERE user_id = $1", [userId]);
  return rows.rows.map((r) => r.group_id);
}

export interface EffectiveApplication {
  application: ApplicationRow;
  decision: AccessDecision;
}

export async function evaluateAccessForUser(
  db: Db,
  orgId: string,
  userId: string,
  applicationId: string,
  now = new Date(),
): Promise<{ application: ApplicationRow; decision: AccessDecision }> {
  const app = await getApplication(db, orgId, applicationId);
  if (!app) throw notFound("برنامه یافت نشد");
  const user = await db.query<{ id: string }>("SELECT id FROM users WHERE id = $1 AND org_id = $2", [userId, orgId]);
  if (!user.rows[0]) throw notFound("کاربر یافت نشد");
  const [assignments, groupIds] = await Promise.all([
    getAssignmentsForApplication(db, orgId, app.id),
    getUserGroupIds(db, userId),
  ]);
  const decision = evaluateApplicationAccess(
    { id: app.id, kind: app.kind, enabled: app.enabled, policy: app.policy, schedule: app.schedule },
    assignments,
    { userId, groupIds, now },
  );
  return { application: app, decision };
}

export async function listEffectiveApplications(
  db: Db,
  orgId: string,
  userId: string,
  now = new Date(),
): Promise<EffectiveApplication[]> {
  const [apps, assignments, groupIds] = await Promise.all([
    db.query<ApplicationRow>(
      `SELECT ${APP_COLUMNS} FROM applications WHERE org_id = $1 AND deleted_at IS NULL ORDER BY category, name`,
      [orgId],
    ),
    db.query<{
      id: string;
      application_id: string;
      principal_type: "user" | "group";
      principal_id: string;
      effect: "allow" | "deny";
      enabled: boolean;
      policy_overrides: Partial<ApplicationPolicy>;
    }>(
      `SELECT id, application_id, principal_type, principal_id, effect, enabled, policy_overrides
         FROM application_assignments WHERE org_id = $1`,
      [orgId],
    ),
    getUserGroupIds(db, userId),
  ]);
  const allAssignments: AccessAssignment[] = assignments.rows.map((r) => ({
    id: r.id,
    applicationId: r.application_id,
    principalType: r.principal_type,
    principalId: r.principal_id,
    effect: r.effect,
    enabled: r.enabled,
    policyOverrides: r.policy_overrides,
  }));
  return apps.rows.map((app) => ({
    application: app,
    decision: evaluateApplicationAccess(
      { id: app.id, kind: app.kind, enabled: app.enabled, policy: app.policy, schedule: app.schedule },
      allAssignments,
      { userId, groupIds, now },
    ),
  }));
}

export function applicationPolicy(row: ApplicationRow): ApplicationPolicy {
  return mergePolicy({ ...DEFAULT_APPLICATION_POLICY, ...row.policy });
}

export async function requireApplicationLaunchAccess(
  db: Db,
  orgId: string,
  userId: string,
  userLabel: string,
  applicationId: string,
  meta: { ip: string; userAgent: string },
  now = new Date(),
): Promise<{ application: ApplicationRow; decision: AccessDecision; policy: ApplicationPolicy }> {
  const { application, decision } = await evaluateAccessForUser(db, orgId, userId, applicationId, now);
  if (!decision.allowed) {
    await recordAudit(db, {
      orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: userId,
      actorLabel: userLabel,
      action: "session.launch_denied",
      objectType: "application",
      objectId: applicationId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      detail: { reason: decision.reason, matchedAssignmentId: decision.matchedAssignmentId },
    });
    throw forbidden(
      decision.reason === "OUTSIDE_SCHEDULE" ? "این برنامه در این بازه‌ی زمانی در دسترس نیست" : "دسترسی به این برنامه مجاز نیست",
      "APPLICATION_ACCESS_DENIED",
    );
  }
  // Security working hours are an independent restriction (SEC-004): they apply
  // in addition to the per-application assignment schedule, and the stricter
  // rule wins. Evaluation is server-side and audited; the hidden UI is never
  // the enforcement point.
  const workingHours = isWithinWorkingWindows(await loadWorkingWindows(db, orgId, userId), now);
  if (!workingHours.allowed) {
    await recordAudit(db, {
      orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: userId,
      actorLabel: userLabel,
      action: "session.launch_denied",
      objectType: "application",
      objectId: applicationId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      detail: { reason: "OUTSIDE_WORKING_HOURS", windowId: workingHours.windowId },
    });
    throw forbidden("خارج از بازه‌ی کاری مجاز هستید", "OUTSIDE_WORKING_HOURS");
  }
  // The effective policy is the merged/tightened decision policy, not the base
  // app policy. Using the base here would silently ignore assignment overrides.
  return { application, decision, policy: decision.policy };
}
