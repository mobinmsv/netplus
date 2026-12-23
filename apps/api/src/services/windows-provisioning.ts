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
import type { WindowsAccountActionPayload, WindowsAccountSummary } from "@netplus/shared";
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
  owner_user_id: string | null;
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
      `حساب ویندوزی با نام کاربری موردنظر روی میزبان «${hostName}» از قبل وجود دارد؛ نام کاربری دیگری انتخاب کنید یا آن حساب را از بخش کاربران به یک کاربر متصل کنید.`,
    );
  }
  if (code === "PROTECTED_ACCOUNT") {
    return new ApiError(
      409,
      "WINDOWS_ACCOUNT_PROTECTED",
      `حساب ویندوزی انتخاب‌شده روی میزبان «${hostName}» محافظت‌شده است و قابل اتصال یا تغییر نیست.`,
    );
  }
  if (code === "ACCOUNT_NOT_FOUND") {
    return new ApiError(404, "NOT_FOUND", `حساب ویندوزی روی میزبان «${hostName}» یافت نشد.`);
  }
  if (code === "RDP_GROUP_FAILED") {
    return new ApiError(
      502,
      "WINDOWS_ACCOUNT_RDP_FAILED",
      `افزودن حساب به گروه Remote Desktop Users روی میزبان «${hostName}» ناموفق بود.`,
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
    "SELECT id, name, org_id, owner_user_id FROM hosts WHERE org_id=$1 ORDER BY name",
    [orgId],
  );
  return rows.rows;
}

/**
 * Online hosts with a fresh RDP/management report. Missing or stale reports
 * are requested from the agent so user creation does not race the hello
 * reconciliation and never relies on a browser-supplied host state.
 *
 * `forUserId` scopes provisioning to organization hosts plus that user's own
 * personal hosts. Without it (admin creating a new user) only organization
 * hosts are eligible: another user's personal computer never receives their
 * Windows account.
 */
async function eligibleProvisioningHosts(
  db: Db,
  hub: AgentHub,
  orgId: string,
  forUserId?: string,
  personalOnly = false,
): Promise<{ hosts: HostRecord[]; onlineCount: number }> {
  const hosts = (await orgHosts(db, orgId)).filter((host) =>
    personalOnly
      ? forUserId !== undefined && host.owner_user_id === forUserId
      : host.owner_user_id === null || (forUserId !== undefined && host.owner_user_id === forUserId),
  );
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
    /** Explicit admin opt-in to adopt a pre-existing local account with the same username. */
    linkExistingWindowsAccount?: boolean;
  },
): Promise<ProvisionedWindowsAccount[]> {
  const { hosts, onlineCount } = await eligibleProvisioningHosts(db, hub, input.orgId);
  if (hosts.length === 0) {
    throw new ApiError(
      409,
      "WINDOWS_HOST_UNAVAILABLE",
      onlineCount === 0
        ? "هیچ میزبان ویندوزی سازمانی آنلاینی برای ساخت خودکار حساب ویندوز در دسترس نیست؛ ابتدا یک میزبان سازمانی متصل کنید."
        : "میزبان سازمانی آنلاین آماده‌ی مدیریت حساب ویندوز نیست؛ عامل میزبان باید Elevated باشد و RDP listener معتبر گزارش دهد.",
    );
  }
  const disabledDesired = input.status !== undefined && input.status !== "active";
  const provisioned: ProvisionedWindowsAccount[] = [];
  const createdForRollback: ProvisionedWindowsAccount[] = [];
  const adoptions: Array<{ host: HostRecord; account: WindowsAccountSummary }> = [];
  try {
    for (const host of hosts) {
      if (input.linkExistingWindowsAccount) {
        const listed = await hub.requestWindowsAccounts(host.id, { action: "list", payload: {} }, 20_000);
        if (!listed.ok) throw agentFailure(listed.error, host.name);
        const match = listed.data.accounts?.find(
          (account) => account.username.toLowerCase() === input.username.toLowerCase(),
        );
        if (match) {
          if (!match.sid) {
            throw new ApiError(
              502,
              "WINDOWS_ACCOUNT_PROVISION_FAILED",
              `حساب «${match.username}» روی میزبان «${host.name}» SID معتبر ندارد و قابل اتصال نیست.`,
            );
          }
          if (!match.local) {
            throw new ApiError(
              400,
              "WINDOWS_ACCOUNT_NOT_LOCAL",
              `حساب «${match.username}» روی میزبان «${host.name}» محلی نیست؛ فقط حساب محلی قابل اتصال است.`,
            );
          }
          if (match.protectedReason) {
            throw new ApiError(
              409,
              "WINDOWS_ACCOUNT_PROTECTED",
              `حساب «${match.username}» روی میزبان «${host.name}» محافظت‌شده است (${match.protectedReason}) و قابل اتصال نیست.`,
            );
          }
          const claimed = await db.query<{ username: string }>(
            `SELECT u.username FROM user_windows_accounts a JOIN users u ON u.id=a.user_id
              WHERE a.org_id=$1 AND a.host_id=$2 AND (a.sid=$3 OR lower(a.windows_username)=lower($4)) LIMIT 1`,
            [input.orgId, host.id, match.sid, match.username],
          );
          if (claimed.rows[0]) {
            throw new ApiError(
              409,
              "WINDOWS_ACCOUNT_ALREADY_LINKED",
              `حساب «${match.username}» روی میزبان «${host.name}» از قبل به کاربر «${claimed.rows[0].username}» متصل است.`,
            );
          }
          adoptions.push({ host, account: match });
          continue;
        }
      }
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
      const provisionedAccount: ProvisionedWindowsAccount = {
        hostId: host.id,
        hostName: host.name,
        username: account.username,
        sid: account.sid,
        domain: account.domain,
      };
      provisioned.push(provisionedAccount);
      createdForRollback.push(provisionedAccount);
      if (disabledDesired) {
        const disabled = await hub.requestWindowsAccounts(
          host.id,
          { action: "set-enabled", payload: { sid: account.sid, enabled: false } },
          15_000,
        );
        if (!disabled.ok) throw agentFailure(disabled.error, host.name);
      }
    }
    for (const adoption of adoptions) {
      const { host, account } = adoption;
      if (account.enabled !== !disabledDesired) {
        const enabled = await hub.requestWindowsAccounts(
          host.id,
          { action: "set-enabled", payload: { sid: account.sid!, enabled: !disabledDesired } },
          15_000,
        );
        if (!enabled.ok) throw agentFailure(enabled.error, host.name);
      }
      if (!account.remoteDesktopUsers) {
        const rdp = await hub.requestWindowsAccounts(
          host.id,
          { action: "set-rdp", payload: { sid: account.sid!, rdp: true } },
          15_000,
        );
        if (!rdp.ok) throw agentFailure(rdp.error, host.name);
      }
    }
    // Passwords are pushed last. A multi-host failure after an adopted account's
    // password was pushed cannot restore its old password; the portal user is
    // rolled back and the admin must reset that local account.
    for (const adoption of adoptions) {
      const { host, account } = adoption;
      const password = await hub.requestWindowsAccounts(
        host.id,
        { action: "set-password", payload: { sid: account.sid!, password: input.password } },
        20_000,
      );
      if (!password.ok) throw agentFailure(password.error, host.name);
      provisioned.push({
        hostId: host.id,
        hostName: host.name,
        username: account.username,
        sid: account.sid!,
        domain: account.domain,
      });
    }
    for (const account of provisioned) {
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
    return provisioned;
  } catch (error) {
    for (const account of createdForRollback) {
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
  options: { personalOnly?: boolean } = {},
): Promise<WindowsSyncSummary> {
  const user = (
    await db.query<UserRecord>(
      `SELECT id, org_id, username, status, windows_password_version
         FROM users WHERE id=$1 AND ($2::text IS NULL OR org_id::text=$2)`,
      [input.userId, input.orgId ?? null],
    )
  ).rows[0];
  if (!user || user.status !== "active") return { synced: 0, failed: [] };
  const { hosts } = await eligibleProvisioningHosts(db, hub, user.org_id, input.userId, options.personalOnly ?? false);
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

export interface LinkedWindowsAccount {
  readonly hostId: string;
  readonly hostName: string;
  readonly username: string;
  readonly sid: string;
  readonly domain: string | null;
  readonly disabledDesired: boolean;
  readonly syncedPasswordVersion: number;
  readonly synced: boolean;
  readonly lastSyncedAt: Date | null;
}

export interface UnlinkedWindowsAccount {
  readonly hostId: string;
  readonly hostName: string;
  readonly username: string;
  readonly sid: string;
}

const PENDING_PASSWORD_VERSION = 0;

async function requestLinkAccounts(
  hub: AgentHub,
  host: HostRecord,
  request: WindowsAccountActionPayload,
  timeoutMs: number,
): Promise<void> {
  let result;
  try {
    result = await hub.requestWindowsAccounts(host.id, request, timeoutMs);
  } catch {
    throw new ApiError(409, "WINDOWS_ACCOUNTS_UNAVAILABLE", `ارتباط با عامل میزبان «${host.name}» برقرار نشد.`);
  }
  if (!result.ok) throw agentFailure(result.error, host.name);
}

/**
 * Explicit admin action: link a pre-existing, unprotected local Windows account
 * to a portal user. The portal password is never known here, so the link starts
 * with a pending password version and launch stays closed until the next
 * password-bearing login or admin reset synchronizes it.
 */
export async function linkExistingWindowsAccount(
  db: Db,
  hub: AgentHub,
  input: { orgId: string; userId: string; hostId: string; sid: string },
): Promise<LinkedWindowsAccount> {
  const user = (
    await db.query<UserRecord>(
      "SELECT id, org_id, username, status, windows_password_version FROM users WHERE id=$1 AND org_id=$2",
      [input.userId, input.orgId],
    )
  ).rows[0];
  if (!user) throw new ApiError(404, "NOT_FOUND", "کاربر یافت نشد");
  const host = (
    await db.query<HostRecord>(
      "SELECT id, name, org_id, owner_user_id FROM hosts WHERE id=$1 AND org_id=$2",
      [input.hostId, input.orgId],
    )
  ).rows[0];
  // Another user's personal computer is invisible to this action, same as provisioning.
  if (!host || (host.owner_user_id !== null && host.owner_user_id !== user.id)) {
    throw new ApiError(404, "HOST_NOT_FOUND", "میزبان یافت نشد");
  }
  if (!hub.isOnline(host.id)) throw new ApiError(409, "HOST_OFFLINE", "میزبان آفلاین است");
  let state = await loadHostRdpState(db, host.id);
  const reportedAt = state?.reported_at ? new Date(state.reported_at).getTime() : 0;
  if (!state || !reportedAt || Date.now() - reportedAt > REPORT_MAX_AGE_MS) {
    state = await refreshHostRdpState(db, hub, host.id);
  }
  if (!isProvisioningHostReady(state, true)) {
    throw new ApiError(
      409,
      "HOST_MANAGEMENT_BLOCKED",
      `عامل میزبان «${host.name}» برای مدیریت حساب ویندوز آماده نیست؛ عامل باید با دسترسی Administrator اجرا شود و RDP میزبان فعال باشد.`,
    );
  }
  const existing = (
    await db.query<{
      sid: string;
      windows_username: string;
      domain: string | null;
      disabled_desired: boolean;
      synced_password_version: number;
      last_synced_at: Date | null;
    }>(
      `SELECT sid, windows_username, domain, disabled_desired, synced_password_version, last_synced_at
         FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2`,
      [user.id, host.id],
    )
  ).rows[0];
  if (existing) {
    if (existing.sid.toUpperCase() !== input.sid.toUpperCase()) {
      throw new ApiError(
        409,
        "WINDOWS_ACCOUNT_ALREADY_LINKED",
        `کاربر روی میزبان «${host.name}» از قبل به حساب «${existing.windows_username}» متصل است؛ ابتدا اتصال فعلی را بردارید.`,
      );
    }
    return {
      hostId: host.id,
      hostName: host.name,
      username: existing.windows_username,
      sid: existing.sid,
      domain: existing.domain,
      disabledDesired: existing.disabled_desired,
      syncedPasswordVersion: Number(existing.synced_password_version),
      synced: Number(existing.synced_password_version) === Number(user.windows_password_version),
      lastSyncedAt: existing.last_synced_at,
    };
  }
  let listed;
  try {
    listed = await hub.requestWindowsAccounts(host.id, { action: "list", payload: {} }, 20_000);
  } catch {
    throw new ApiError(409, "WINDOWS_ACCOUNTS_UNAVAILABLE", `ارتباط با عامل میزبان «${host.name}» برقرار نشد.`);
  }
  if (!listed.ok) throw agentFailure(listed.error, host.name);
  const account = listed.data.accounts?.find(
    (candidate) => candidate.sid?.toUpperCase() === input.sid.toUpperCase(),
  );
  if (!account?.sid) {
    throw new ApiError(404, "NOT_FOUND", `حساب ویندوزی با این SID روی میزبان «${host.name}» یافت نشد.`);
  }
  if (!account.local) {
    throw new ApiError(400, "WINDOWS_ACCOUNT_NOT_LOCAL", "فقط حساب‌های محلی ویندوز قابل اتصال به کاربر پورتال هستند.");
  }
  if (account.protectedReason) {
    throw new ApiError(
      409,
      "WINDOWS_ACCOUNT_PROTECTED",
      `حساب «${account.username}» محافظت‌شده است (${account.protectedReason}) و قابل اتصال نیست.`,
    );
  }
  const claimed = (
    await db.query<{ username: string }>(
      `SELECT u.username FROM user_windows_accounts a JOIN users u ON u.id=a.user_id
        WHERE a.org_id=$1 AND a.host_id=$2 AND (a.sid=$3 OR lower(a.windows_username)=lower($4)) LIMIT 1`,
      [input.orgId, host.id, account.sid, account.username],
    )
  ).rows[0];
  if (claimed) {
    throw new ApiError(
      409,
      "WINDOWS_ACCOUNT_ALREADY_LINKED",
      `حساب «${account.username}» روی میزبان «${host.name}» از قبل به کاربر «${claimed.username}» متصل است.`,
    );
  }
  const disabledDesired = user.status !== "active";
  if (account.enabled !== !disabledDesired) {
    await requestLinkAccounts(
      hub,
      host,
      { action: "set-enabled", payload: { sid: account.sid, enabled: !disabledDesired } },
      15_000,
    );
  }
  if (!account.remoteDesktopUsers) {
    await requestLinkAccounts(
      hub,
      host,
      { action: "set-rdp", payload: { sid: account.sid, rdp: true } },
      15_000,
    );
  }
  try {
    await db.query(
      `INSERT INTO user_windows_accounts
         (org_id, user_id, host_id, windows_username, sid, domain, disabled_desired,
          synced_password_version, last_synced_at, last_error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL,NULL)`,
      [
        input.orgId,
        user.id,
        host.id,
        account.username,
        account.sid,
        account.domain,
        disabledDesired,
        PENDING_PASSWORD_VERSION,
      ],
    );
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ApiError(409, "WINDOWS_ACCOUNT_ALREADY_LINKED", "این حساب ویندوزی یا این کاربر روی میزبان از قبل متصل شده است.");
    }
    throw error;
  }
  return {
    hostId: host.id,
    hostName: host.name,
    username: account.username,
    sid: account.sid,
    domain: account.domain,
    disabledDesired,
    syncedPasswordVersion: PENDING_PASSWORD_VERSION,
    synced: false,
    lastSyncedAt: null,
  };
}

/** Removes only the NetPlus mapping; the local Windows account is left untouched. */
export async function unlinkUserWindowsAccount(
  db: Db,
  input: { orgId: string; userId: string; hostId: string },
): Promise<UnlinkedWindowsAccount> {
  const row = await db.query<{ id: string; windows_username: string; sid: string; host_name: string }>(
    `SELECT a.id, a.windows_username, a.sid, h.name AS host_name
       FROM user_windows_accounts a JOIN hosts h ON h.id=a.host_id
      WHERE a.org_id=$1 AND a.user_id=$2 AND a.host_id=$3`,
    [input.orgId, input.userId, input.hostId],
  );
  const account = row.rows[0];
  if (!account) throw new ApiError(404, "NOT_FOUND", "حساب ویندوزی متصلی برای این کاربر روی این میزبان یافت نشد.");
  await db.query("DELETE FROM user_windows_accounts WHERE id=$1", [account.id]);
  return {
    hostId: input.hostId,
    hostName: account.host_name,
    username: account.windows_username,
    sid: account.sid,
  };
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
