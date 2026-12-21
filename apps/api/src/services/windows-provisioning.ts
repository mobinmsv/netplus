/**
 * Automatic per-host Windows local accounts for portal users.
 *
 * Passwords are accepted only as function arguments while the portal password
 * is in memory, sent once to the elevated host agent, and never stored or
 * logged. Sync progress is tracked by (users.windows_password_version,
 * user_windows_accounts.synced_password_version).
 */
import type { Db } from "../db/index.js";
import type { AgentHub } from "./agent-hub.js";
import { ApiError } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import {
  evaluateHostReadiness,
  loadHostRdpState,
  refreshHostRdpState,
  type HostRdpStateRow,
} from "./host-rdp.js";

export interface UserWindowsAccountRow {
  id: string;
  org_id: string;
  user_id: string;
  host_id: string;
  windows_username: string;
  sid: string;
  domain: string | null;
  disabled_desired: boolean;
  synced_password_version: number;
  created_at: Date;
  updated_at: Date;
  last_synced_at: Date | null;
  last_error: string | null;
  host_name?: string;
}

export interface ProvisionedWindowsAccount {
  readonly hostId: string;
  readonly hostName: string;
  readonly username: string;
  readonly sid: string;
  readonly domain: string | null;
}

export interface WindowsSyncSummary {
  readonly synced: number;
  readonly failed: Array<{ hostId: string; code: string }>;
}

interface HostRecord {
  id: string;
  name: string;
  org_id: string;
}

interface UserRecord {
  id: string;
  org_id: string;
  username: string;
  status: string;
  windows_password_version: number;
}

const ACCOUNT_DESCRIPTION = "NetPlus portal user";
const REPORT_MAX_AGE_MS = 2 * 60_000;

/** A host may receive an automatically provisioned account only when online and management-ready. */
export function isProvisioningHostReady(state: HostRdpStateRow | null, online: boolean): boolean {
  if (!state || !online) return false;
  return evaluateHostReadiness(state, true).rdpReady && state.management_elevated;
}

function agentFailure(error: { code?: string; message?: string }, hostName: string): ApiError {
  const code = error.code ?? "WINDOWS_ACCOUNT_PROVISION_FAILED";
  if (code === "ACCOUNT_EXISTS") {
    return new ApiError(
      409,
      "WINDOWS_ACCOUNT_EXISTS",
      `حساب ویندوزی با نام کاربری موردنظر روی میزبان «${hostName}» از قبل وجود دارد؛ نام کاربری دیگری انتخاب کنید.`,
    );
  }
  if (code === "BLOCKED_PRIVILEGE") {
    return new ApiError(
      409,
      "HOST_MANAGEMENT_BLOCKED",
      `عامل میزبان «${hostName}» با دسترسی Administrator اجرا نشده است؛ Provisioning حساب ویندوز ممکن نیست.`,
    );
  }
  if (code === "PASSWORD_REJECTED" || code === "INVALID_PASSWORD") {
    return new ApiError(
      400,
      "WINDOWS_PASSWORD_REJECTED",
      `رمز عبور توسط سیاست رمز عبور محلی میزبان «${hostName}» رد شد.`,
    );
  }
  if (code === "INVALID_USERNAME") {
    return new ApiError(400, "WINDOWS_USERNAME_INVALID", "نام کاربری برای حساب محلی ویندوز معتبر نیست.");
  }
  return new ApiError(
    502,
    "WINDOWS_ACCOUNT_PROVISION_FAILED",
    `ساخت حساب ویندوزی روی میزبان «${hostName}» ناموفق بود (${code}).`,
  );
}

async function orgHosts(db: Db, orgId: string): Promise<HostRecord[]> {
  const rows = await db.query<HostRecord>(
    "SELECT id, name, org_id FROM hosts WHERE org_id=$1 ORDER BY name",
    [orgId],
  );
  return rows.rows;
}

/**
 * Online hosts with a fresh RDP/management report. Missing or stale reports
 * are requested from the agent so user creation does not race the hello
 * reconciliation and never relies on a browser-supplied host state.
 */
async function eligibleProvisioningHosts(
  db: Db,
  hub: AgentHub,
  orgId: string,
): Promise<{ hosts: HostRecord[]; onlineCount: number }> {
  const hosts = await orgHosts(db, orgId);
  const eligible: HostRecord[] = [];
  let onlineCount = 0;
  for (const host of hosts) {
    if (!hub.isOnline(host.id)) continue;
    onlineCount++;
    let state = await loadHostRdpState(db, host.id);
    const reportedAt = state?.reported_at ? new Date(state.reported_at).getTime() : 0;
    if (!state || !reportedAt || Date.now() - reportedAt > REPORT_MAX_AGE_MS) {
      state = await refreshHostRdpState(db, hub, host.id);
    }
    if (isProvisioningHostReady(state, true)) eligible.push(host);
  }
  return { hosts: eligible, onlineCount };
}

export async function loadUserWindowsAccounts(
  db: Db,
  orgId: string,
  userId: string,
): Promise<UserWindowsAccountRow[]> {
  const rows = await db.query<UserWindowsAccountRow>(
    `SELECT a.id, a.org_id, a.user_id, a.host_id, a.windows_username, a.sid, a.domain,
            a.disabled_desired, a.synced_password_version, a.created_at, a.updated_at,
            a.last_synced_at, a.last_error, h.name AS host_name
       FROM user_windows_accounts a JOIN hosts h ON h.id=a.host_id
      WHERE a.org_id=$1 AND a.user_id=$2
      ORDER BY h.name`,
    [orgId, userId],
  );
  return rows.rows;
}

async function upsertUserWindowsAccount(
  db: Db,
  input: {
    orgId: string;
    userId: string;
    hostId: string;
    username: string;
    sid: string;
    domain: string | null;
    passwordVersion: number;
    disabledDesired: boolean;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO user_windows_accounts
       (org_id, user_id, host_id, windows_username, sid, domain, disabled_desired,
        synced_password_version, last_synced_at, last_error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),NULL)
     ON CONFLICT (user_id, host_id) DO UPDATE SET
       windows_username=EXCLUDED.windows_username, sid=EXCLUDED.sid, domain=EXCLUDED.domain,
       disabled_desired=EXCLUDED.disabled_desired, synced_password_version=EXCLUDED.synced_password_version,
       last_synced_at=now(), last_error=NULL, updated_at=now()`,
    [
      input.orgId,
      input.userId,
      input.hostId,
      input.username,
      input.sid,
      input.domain,
      input.disabledDesired,
      input.passwordVersion,
    ],
  );
}

export async function provisionNewPortalUser(
  db: Db,
  hub: AgentHub,
  input: {
    orgId: string;
    userId: string;
    username: string;
    displayName: string;
    password: string;
    passwordVersion: number;
    status?: string;
  },
): Promise<ProvisionedWindowsAccount[]> {
  const { hosts, onlineCount } = await eligibleProvisioningHosts(db, hub, input.orgId);
  if (hosts.length === 0) {
    throw new ApiError(
      409,
      "WINDOWS_HOST_UNAVAILABLE",
      onlineCount === 0
        ? "هیچ میزبان ویندوزی آنلاینی برای ساخت خودکار حساب ویندوز در دسترس نیست؛ ابتدا عامل میزبان را متصل کنید."
        : "میزبان آنلاین آماده‌ی مدیریت حساب ویندوز نیست؛ عامل میزبان باید Elevated باشد و RDP listener معتبر گزارش دهد.",
    );
  }
  const disabledDesired = input.status !== undefined && input.status !== "active";
  const created: ProvisionedWindowsAccount[] = [];
  try {
    for (const host of hosts) {
      const result = await hub.requestWindowsAccounts(
        host.id,
        {
          action: "create",
          payload: {
            username: input.username,
            password: input.password,
            rdp: true,
            description: `${ACCOUNT_DESCRIPTION} (${input.displayName})`.slice(0, 256),
          },
        },
        30_000,
      );
      if (!result.ok) throw agentFailure(result.error, host.name);
      const account = result.data.account;
      if (!account?.sid) {
        throw new ApiError(502, "WINDOWS_ACCOUNT_PROVISION_FAILED", "حساب ساخته شد اما SID آن خوانده نشد.");
      }
      created.push({
        hostId: host.id,
        hostName: host.name,
        username: account.username,
        sid: account.sid,
        domain: account.domain,
      });
      if (disabledDesired) {
        const disabled = await hub.requestWindowsAccounts(
          host.id,
          { action: "set-enabled", payload: { sid: account.sid, enabled: false } },
          15_000,
        );
        if (!disabled.ok) throw agentFailure(disabled.error, host.name);
      }
    }
    for (const account of created) {
      await upsertUserWindowsAccount(db, {
        orgId: input.orgId,
        userId: input.userId,
        hostId: account.hostId,
        username: account.username,
        sid: account.sid,
        domain: account.domain,
        passwordVersion: input.passwordVersion,
        disabledDesired,
      });
    }
    return created;
  } catch (error) {
    for (const account of created) {
      await hub
        .requestWindowsAccounts(
          account.hostId,
          { action: "delete", payload: { sid: account.sid } },
          15_000,
        )
        .catch(() => undefined);
    }
    throw error;
  }
}

async function adoptLegacyIdentity(
  db: Db,
  hub: AgentHub,
  input: {
    orgId: string;
    userId: string;
    username: string;
    password: string;
    passwordVersion: number;
    host: HostRecord;
  },
): Promise<ProvisionedWindowsAccount | null> {
  const legacy = (
    await db.query<{ sid: string; username: string; domain: string | null }>(
      "SELECT sid, username, domain FROM windows_identities WHERE org_id=$1 AND user_id=$2",
      [input.orgId, input.userId],
    )
  ).rows[0];
  if (!legacy || legacy.username.toLowerCase() !== input.username.toLowerCase()) return null;
  const list = await hub.requestWindowsAccounts(input.host.id, { action: "list", payload: {} }, 15_000);
  if (!list.ok) return null;
  const match = list.data.accounts?.find(
    (account) => account.sid?.toUpperCase() === legacy.sid.toUpperCase() && account.local,
  );
  if (!match?.sid) return null;
  const reset = await hub.requestWindowsAccounts(
    input.host.id,
    { action: "set-password", payload: { sid: match.sid, password: input.password } },
    20_000,
  );
  if (!reset.ok) return null;
  await upsertUserWindowsAccount(db, {
    orgId: input.orgId,
    userId: input.userId,
    hostId: input.host.id,
    username: match.username,
    sid: match.sid,
    domain: match.domain,
    passwordVersion: input.passwordVersion,
    disabledDesired: false,
  });
  return {
    hostId: input.host.id,
    hostName: input.host.name,
    username: match.username,
    sid: match.sid,
    domain: match.domain,
  };
}

/** Best-effort reconciliation while a successful login's password is in memory. */
export async function syncWindowsAccountsOnLogin(
  db: Db,
  hub: AgentHub,
  input: { userId: string; password: string; orgId?: string },
): Promise<WindowsSyncSummary> {
  const user = (
    await db.query<UserRecord>(
      `SELECT id, org_id, username, status, windows_password_version
         FROM users WHERE id=$1 AND ($2::text IS NULL OR org_id::text=$2)`,
      [input.userId, input.orgId ?? null],
    )
  ).rows[0];
  if (!user || user.status !== "active") return { synced: 0, failed: [] };
  const { hosts } = await eligibleProvisioningHosts(db, hub, user.org_id);
  if (hosts.length === 0) return { synced: 0, failed: [] };
  const accounts = await loadUserWindowsAccounts(db, user.org_id, input.userId);
  const byHost = new Map(accounts.map((account) => [account.host_id, account]));
  let synced = 0;
  const failed: Array<{ hostId: string; code: string }> = [];
  for (const host of hosts) {
    const existing = byHost.get(host.id);
    try {
      if (existing) {
        if (existing.synced_password_version >= user.windows_password_version) continue;
        const result = await hub.requestWindowsAccounts(
          host.id,
          { action: "set-password", payload: { sid: existing.sid, password: input.password } },
          15_000,
        );
        if (!result.ok) throw agentFailure(result.error, host.name);
        await db.query(
          "UPDATE user_windows_accounts SET synced_password_version=$2, last_synced_at=now(), last_error=NULL, updated_at=now() WHERE user_id=$1 AND host_id=$3",
          [input.userId, user.windows_password_version, host.id],
        );
        synced++;
      } else {
        const result = await hub.requestWindowsAccounts(
          host.id,
          {
            action: "create",
            payload: { username: user.username, password: input.password, rdp: true, description: ACCOUNT_DESCRIPTION },
          },
          18_000,
        );
        const createdAccount = result.ok ? result.data.account : undefined;
        if (result.ok && createdAccount?.sid) {
          await upsertUserWindowsAccount(db, {
            orgId: user.org_id,
            userId: input.userId,
            hostId: host.id,
            username: createdAccount.username,
            sid: createdAccount.sid,
            domain: createdAccount.domain,
            passwordVersion: user.windows_password_version,
            disabledDesired: false,
          });
          synced++;
        } else if (!result.ok && result.error.code === "ACCOUNT_EXISTS") {
          const adopted = await adoptLegacyIdentity(db, hub, {
            orgId: user.org_id,
            userId: input.userId,
            username: user.username,
            password: input.password,
            passwordVersion: user.windows_password_version,
            host,
          });
          if (adopted) synced++;
          else failed.push({ hostId: host.id, code: "ACCOUNT_EXISTS" });
        } else if (!result.ok) {
          failed.push({ hostId: host.id, code: result.error.code });
        } else {
          failed.push({ hostId: host.id, code: "ACCOUNT_READBACK_FAILED" });
        }
      }
    } catch (error) {
      failed.push({
        hostId: host.id,
        code: error instanceof ApiError ? error.code : "WINDOWS_ACCOUNT_SYNC_FAILED",
      });
    }
  }
  if (failed.length > 0) {
    await recordAudit(db, {
      orgId: user.org_id,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: input.userId,
      actorLabel: user.username,
      action: "user.windows_sync_failed",
      objectType: "user",
      objectId: input.userId,
      detail: { failedCount: failed.length, hostIds: failed.map((item) => item.hostId) },
    }).catch(() => undefined);
  }
  return { synced, failed };
}

export async function incrementWindowsPasswordVersion(db: Db, userId: string): Promise<number> {
  const row = await db.query<{ windows_password_version: number }>(
    "UPDATE users SET windows_password_version = windows_password_version + 1 WHERE id=$1 RETURNING windows_password_version",
    [userId],
  );
  return Number(row.rows[0]?.windows_password_version ?? 1);
}

export async function syncWindowsPasswordAfterChange(
  db: Db,
  hub: AgentHub,
  input: { orgId: string; userId: string; password: string; passwordVersion: number },
): Promise<WindowsSyncSummary> {
  const accounts = await loadUserWindowsAccounts(db, input.orgId, input.userId);
  let synced = 0;
  const failed: Array<{ hostId: string; code: string }> = [];
  for (const account of accounts) {
    if (!hub.isOnline(account.host_id)) {
      failed.push({ hostId: account.host_id, code: "HOST_OFFLINE" });
      await db
        .query(
          "UPDATE user_windows_accounts SET last_error=$3, updated_at=now() WHERE user_id=$1 AND host_id=$2",
          [input.userId, account.host_id, "HOST_OFFLINE"],
        )
        .catch(() => undefined);
      continue;
    }
    try {
      const result = await hub.requestWindowsAccounts(
        account.host_id,
        { action: "set-password", payload: { sid: account.sid, password: input.password } },
        20_000,
      );
      if (!result.ok) throw agentFailure(result.error, account.host_name ?? account.host_id);
      await db.query(
        "UPDATE user_windows_accounts SET synced_password_version=$3, last_synced_at=now(), last_error=NULL, updated_at=now() WHERE user_id=$1 AND host_id=$2",
        [input.userId, account.host_id, input.passwordVersion],
      );
      synced++;
    } catch (error) {
      const code =
        error instanceof ApiError
          ? error.code
          : (error as Error)?.message ?? "WINDOWS_ACCOUNT_SYNC_FAILED";
      failed.push({ hostId: account.host_id, code });
      await db
        .query(
          "UPDATE user_windows_accounts SET last_error=$3, updated_at=now() WHERE user_id=$1 AND host_id=$2",
          [input.userId, account.host_id, code.slice(0, 120)],
        )
        .catch(() => undefined);
    }
  }
  return { synced, failed };
}

export async function applyWindowsAccountDisabledState(
  db: Db,
  hub: AgentHub,
  userId: string,
  disabled: boolean,
): Promise<WindowsSyncSummary> {
  await db.query(
    "UPDATE user_windows_accounts SET disabled_desired=$2, updated_at=now() WHERE user_id=$1",
    [userId, disabled],
  );
  const accounts = await db.query<UserWindowsAccountRow & { host_name: string }>(
    `SELECT a.id, a.org_id, a.user_id, a.host_id, a.windows_username, a.sid, a.domain,
            a.disabled_desired, a.synced_password_version, a.created_at, a.updated_at,
            a.last_synced_at, a.last_error, h.name AS host_name
       FROM user_windows_accounts a JOIN hosts h ON h.id=a.host_id
      WHERE a.user_id=$1`,
    [userId],
  );
  let synced = 0;
  const failed: Array<{ hostId: string; code: string }> = [];
  for (const account of accounts.rows) {
    if (!hub.isOnline(account.host_id)) {
      failed.push({ hostId: account.host_id, code: "HOST_OFFLINE" });
      await db
        .query("UPDATE user_windows_accounts SET last_error='HOST_OFFLINE', updated_at=now() WHERE id=$1", [
          account.id,
        ])
        .catch(() => undefined);
      continue;
    }
    try {
      const result = await hub.requestWindowsAccounts(
        account.host_id,
        { action: "set-enabled", payload: { sid: account.sid, enabled: !disabled } },
        15_000,
      );
      if (!result.ok) throw agentFailure(result.error, account.host_name);
      await db.query(
        "UPDATE user_windows_accounts SET last_synced_at=now(), last_error=NULL, updated_at=now() WHERE id=$1",
        [account.id],
      );
      synced++;
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "WINDOWS_ACCOUNT_STATE_FAILED";
      failed.push({ hostId: account.host_id, code });
      await db
        .query("UPDATE user_windows_accounts SET last_error=$2, updated_at=now() WHERE id=$1", [
          account.id,
          code.slice(0, 120),
        ])
        .catch(() => undefined);
    }
  }
  return { synced, failed };
}

export async function reconcileWindowsAccountsForHost(
  db: Db,
  hub: AgentHub,
  hostId: string,
  orgId: string,
): Promise<void> {
  if (!hub.isOnline(hostId)) return;
  const rows = await db.query<{
    id: string;
    sid: string;
    disabled_desired: boolean;
    user_status: string;
  }>(
    `SELECT a.id, a.sid, a.disabled_desired, u.status AS user_status
       FROM user_windows_accounts a JOIN users u ON u.id=a.user_id
      WHERE a.org_id=$1 AND a.host_id=$2`,
    [orgId, hostId],
  );
  for (const account of rows.rows) {
    const shouldDisable = account.disabled_desired || account.user_status !== "active";
    try {
      const result = await hub.requestWindowsAccounts(
        hostId,
        { action: "set-enabled", payload: { sid: account.sid, enabled: !shouldDisable } },
        10_000,
      );
      if (!result.ok) {
        await db
          .query("UPDATE user_windows_accounts SET last_error=$2, updated_at=now() WHERE id=$1", [
            account.id,
            result.error.code.slice(0, 120),
          ])
          .catch(() => undefined);
      } else {
        await db
          .query("UPDATE user_windows_accounts SET last_error=NULL, last_synced_at=now(), updated_at=now() WHERE id=$1", [
            account.id,
          ])
          .catch(() => undefined);
      }
    } catch {
      /* host errors are reflected on the next reconcile/status read */
    }
  }
}

export interface LaunchReadyWindowsAccount {
  readonly username: string;
  readonly domain: string;
  readonly sid: string;
  readonly accountId: string;
}

export async function findLaunchReadyWindowsAccount(
  db: Db,
  userId: string,
  hostId: string,
): Promise<LaunchReadyWindowsAccount | null> {
  const row = await db.query<{
    id: string;
    windows_username: string;
    domain: string | null;
    sid: string;
  }>(
    `SELECT a.id, a.windows_username, a.domain, a.sid
       FROM user_windows_accounts a JOIN users u ON u.id=a.user_id
      WHERE a.user_id=$1 AND a.host_id=$2
        AND a.disabled_desired=false AND u.status='active'
        AND a.synced_password_version = u.windows_password_version
      LIMIT 1`,
    [userId, hostId],
  );
  const account = row.rows[0];
  if (!account) return null;
  return {
    username: account.windows_username,
    domain: account.domain ?? "",
    sid: account.sid,
    accountId: account.id,
  };
}

export async function listLaunchReadyWindowsAccounts(
  db: Db,
  userId: string,
): Promise<Map<string, LaunchReadyWindowsAccount>> {
  const rows = await db.query<{
    id: string;
    host_id: string;
    windows_username: string;
    domain: string | null;
    sid: string;
  }>(
    `SELECT a.id, a.host_id, a.windows_username, a.domain, a.sid
       FROM user_windows_accounts a JOIN users u ON u.id=a.user_id
      WHERE a.user_id=$1 AND a.disabled_desired=false AND u.status='active'
        AND a.synced_password_version = u.windows_password_version`,
    [userId],
  );
  return new Map(
    rows.rows.map((row) => [
      row.host_id,
      {
        username: row.windows_username,
        domain: row.domain ?? "",
        sid: row.sid,
        accountId: row.id,
      },
    ]),
  );
}
