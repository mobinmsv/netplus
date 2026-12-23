/**
 * Application-driven RDP launch creation.
 *
 * A portal launch is keyed by application id only. The server checks normal
 * application access (assignment, explicit deny, schedule, working hours),
 * selects an online host whose agent reported a pinned RDP listener and has a
 * synchronized Windows account for the user, creates `sessions` +
 * `rdp_launches`, and mints a short-lived one-time gateway ticket bound to the
 * launch record and its JTI. The browser never supplies host, port, program or
 * credentials.
 */
import { randomUUID } from "node:crypto";
import { RDP_CLEANPATH_WS_PATH, type RdpExecutionMode, type RdpLaunchPolicy, type RdpLaunchResponse } from "@netplus/shared";
import type { Db } from "../db/index.js";
import { withTransaction } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "./agent-hub.js";
import type { RdpGatewayRuntime } from "../transport/rdp-gateway/runtime.js";
import { RDP_GATEWAY_CAPABILITY_TRUTH } from "../transport/rdp-gateway/capabilities.js";
import { requireApplicationLaunchAccess } from "./authorization.js";
import { selectHost, type HostCandidate } from "./broker.js";
import { recordAudit, recordSessionEvent } from "../lib/audit.js";
import { conflict, serviceUnavailable, ApiError } from "../lib/errors.js";
import { issueSessionToken } from "./sessions.js";
import {
  evaluateHostReadiness,
  loadHostRdpState,
  refreshHostRdpState,
  type HostRdpStateRow,
} from "./host-rdp.js";
import {
  listLaunchReadyWindowsAccounts,
  type LaunchReadyWindowsAccount,
} from "./windows-provisioning.js";

const REPORT_MAX_AGE_MS = 2 * 60_000;
const WINDOWS_ABSOLUTE_PATH = /^(?:[a-zA-Z]:\\|\\\\)/;

interface HostRow {
  id: string;
  name: string;
  maintenance: boolean;
  weight: number;
  owner_user_id: string | null;
}

export interface CreateRdpLaunchInput {
  orgId: string;
  userId: string;
  userLabel: string;
  applicationId: string;
  authSessionId: string;
  ip: string;
  userAgent: string;
}

export interface CreatedRdpLaunch {
  readonly launchId: string;
  readonly sessionId: string;
  readonly hostId: string;
  readonly jti: string;
  readonly expiresAt: Date;
  readonly response: RdpLaunchResponse;
}

export function formatRdpDestination(host: string, port: number): string {
  const value = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `${value}:${port}`;
}

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

async function freshHostState(
  db: Db,
  hub: AgentHub,
  hostId: string,
): Promise<HostRdpStateRow | null> {
  let state = await loadHostRdpState(db, hostId);
  const reportedAt = state?.reported_at ? new Date(state.reported_at).getTime() : 0;
  if (!state || !reportedAt || Date.now() - reportedAt > REPORT_MAX_AGE_MS) {
    state = await refreshHostRdpState(db, hub, hostId);
  }
  return state;
}

function remoteAppFailure(state: HostRdpStateRow, applicationPath: string): string {
  if (!state.management_elevated) {
    return "مجوز RemoteApp میزبان آماده نیست: عامل میزبان باید با دسترسی Administrator اجرا شود.";
  }
  if (!state.remoteapp_sync_ok) {
    return "مجوز RemoteApp میزبان آماده نیست: همگام‌سازی فهرست برنامه‌های میزبان ناموفق بوده است.";
  }
  const normalized = applicationPath.trim().toLowerCase();
  const synced = Array.isArray(state.remoteapp_synced_paths)
    ? state.remoteapp_synced_paths.some(
        (value) => typeof value === "string" && value.trim().toLowerCase() === normalized,
      )
    : false;
  return synced
    ? "مجوز RemoteApp میزبان آماده نیست."
    : "مجوز RemoteApp میزبان برای این برنامه هنوز همگام نشده است؛ وضعیت میزبان را در بخش میزبان‌ها بررسی کنید.";
}

function accountMissingError(assignedDesktop: boolean): ApiError {
  return assignedDesktop
    ? conflict(
        "حساب ویندوزی تخصیص‌یافته برای این دسکتاپ روی میزبان آماده یا همگام نیست؛ مدیر باید حساب کاربر انتخاب‌شده را همگام کند.",
        "WINDOWS_DESKTOP_ACCOUNT_NOT_SYNCED",
      )
    : conflict(
        "حساب ویندوزی کاربر روی میزبان آماده همگام نیست؛ رمز عبور پرتال را به‌روزرسانی کنید یا دوباره وارد شوید تا همگام‌سازی انجام شود.",
        "WINDOWS_ACCOUNT_NOT_SYNCED",
      );
}

function hostFailure(
  state: HostRdpStateRow | null,
  account: LaunchReadyWindowsAccount | undefined,
  mode: RdpExecutionMode,
  applicationPath: string,
  assignedDesktop: boolean,
): ApiError | null {
  if (!state || !evaluateHostReadiness(state, true).rdpReady) {
    return serviceUnavailable(
      "میزبان آماده‌ی RDP نیست؛ عامل میزبان باید آنلاین و Elevated باشد و listener و گواهی RDP را گزارش دهد.",
      "RDP_HOST_NOT_READY",
    );
  }
  if (mode === "remoteapp" && !evaluateHostReadiness(state, true, applicationPath).remoteAppReady) {
    return conflict(remoteAppFailure(state, applicationPath), "REMOTEAPP_NOT_READY");
  }
  if (!account) return accountMissingError(assignedDesktop);
  return null;
}

export async function createRdpLaunch(
  db: Db,
  config: Pick<RuntimeConfig, "rdpGateway"> & { readonly controlKeys?: RuntimeConfig["controlKeys"] },
  hub: AgentHub,
  runtime: RdpGatewayRuntime,
  input: CreateRdpLaunchInput,
): Promise<CreatedRdpLaunch> {
  const { application, policy } = await requireApplicationLaunchAccess(
    db,
    input.orgId,
    input.userId,
    input.userLabel,
    input.applicationId,
    { ip: input.ip, userAgent: input.userAgent },
  );

  const mode: RdpExecutionMode = application.kind === "desktop" ? "desktop" : "remoteapp";
  const remoteAppProgram = mode === "remoteapp" ? application.executable_path.trim() : "";
  const remoteAppArguments = mode === "remoteapp" ? application.arguments ?? "" : "";
  const remoteAppWorkingDirectory = mode === "remoteapp" ? application.working_directory.trim() : "";
  if (
    mode === "remoteapp" &&
    (!remoteAppProgram ||
      !WINDOWS_ABSOLUTE_PATH.test(remoteAppProgram) ||
      hasControlCharacters(remoteAppProgram) ||
      hasControlCharacters(remoteAppArguments) ||
      hasControlCharacters(remoteAppWorkingDirectory))
  ) {
    throw conflict("برنامه‌ی RemoteApp مسیر اجرایی معتبر ندارد", "APPLICATION_NOT_CONFIGURED");
  }

  const deny = async (reason: string, error: ApiError): Promise<never> => {
    await recordAudit(db, {
      orgId: input.orgId,
      category: "security",
      severity: "warning",
      actorType: "user",
      actorId: input.userId,
      actorLabel: input.userLabel,
      action: "rdp.launch_denied",
      objectType: "application",
      objectId: application.id,
      ip: input.ip,
      userAgent: input.userAgent,
      detail: { reason },
    }).catch(() => undefined);
    throw error;
  };

  const assignedDesktopUserId = mode === "desktop" ? application.desktop_user_id ?? null : null;
  const runAsUserId = assignedDesktopUserId ?? input.userId;
  const isOwnAccount = runAsUserId === input.userId;
  const isAssignedDesktop = assignedDesktopUserId !== null && !isOwnAccount;
  if (assignedDesktopUserId) {
    const assignedUser = (
      await db.query<{ status: string }>("SELECT status FROM users WHERE id=$1 AND org_id=$2", [
        assignedDesktopUserId,
        input.orgId,
      ])
    ).rows[0];
    if (!assignedUser || assignedUser.status !== "active") {
      return deny(
        "desktop_assigned_user_unavailable",
        conflict(
          "کاربر تخصیص‌یافته برای این دسکتاپ ویندوزی در دسترس یا فعال نیست؛ مدیر باید حساب اجراکننده را دوباره انتخاب کند.",
          "DESKTOP_ASSIGNED_USER_UNAVAILABLE",
        ),
      );
    }
  }

  const hosts = (
    await db.query<HostRow>(
      "SELECT id, name, maintenance, weight, owner_user_id FROM hosts WHERE org_id=$1 ORDER BY name",
      [input.orgId],
    )
  ).rows;
  const readyAccounts = await listLaunchReadyWindowsAccounts(db, runAsUserId);
  const activeSessionCounts = new Map(
    (
      await db.query<{ host_id: string; count: string }>(
        `SELECT host_id, count(*)::text AS count FROM sessions
          WHERE status IN ('requested','launching','running','disconnected') GROUP BY host_id`,
      )
    ).rows.map((row) => [row.host_id, Number(row.count)]),
  );

  const evaluate = async (host: HostRow) => {
    const online = hub.isOnline(host.id);
    if (!online || host.maintenance) return { host, online, state: null, account: readyAccounts.get(host.id) };
    const state = await freshHostState(db, hub, host.id);
    return { host, online, state, account: readyAccounts.get(host.id) };
  };

  const evaluated = await Promise.all(hosts.map((host) => evaluate(host)));

  if (application.host_id) {
    const pinned = evaluated.find((entry) => entry.host.id === application.host_id);
    if (!pinned || !pinned.online || pinned.host.maintenance) {
      return deny(
        "pinned_host_unavailable",
        serviceUnavailable("میزبان اختصاصی این برنامه آفلاین یا در حال تعمیر است", "NO_HOST_AVAILABLE"),
      );
    }
    if (pinned.host.owner_user_id && pinned.host.owner_user_id !== input.userId) {
      return deny(
        "pinned_host_not_owned",
        serviceUnavailable("میزبان اختصاصی این برنامه برای حساب شما در دسترس نیست", "NO_HOST_AVAILABLE"),
      );
    }
    const failure = hostFailure(pinned.state, pinned.account, mode, remoteAppProgram, isAssignedDesktop);
    if (failure) {
      const reason =
        failure.code === "REMOTEAPP_NOT_READY"
          ? "remoteapp_not_ready"
          : failure.code === "WINDOWS_ACCOUNT_NOT_SYNCED" || failure.code === "WINDOWS_DESKTOP_ACCOUNT_NOT_SYNCED"
            ? "windows_account_not_ready"
            : "rdp_host_not_ready";
      return deny(reason, failure);
    }
  }

  // Personal hosts are only launchable by their owner; organization hosts
  // (owner NULL) remain shared through normal assignment/load balancing.
  const ownedByRequester = (ownerUserId: string | null) =>
    ownerUserId === null || ownerUserId === input.userId;
  const eligibleEvaluated = evaluated.filter((entry) => ownedByRequester(entry.host.owner_user_id));
  const online = eligibleEvaluated.filter((entry) => entry.online && !entry.host.maintenance);
  if (online.length === 0) {
    return deny(
      "no_online_host",
      serviceUnavailable("هیچ میزبان آنلاینی برای اجرای این برنامه وجود ندارد", "NO_HOST_AVAILABLE"),
    );
  }
  const rdpReady = online.filter(
    (entry) => entry.state !== null && evaluateHostReadiness(entry.state, true).rdpReady,
  );
  if (rdpReady.length === 0) {
    return deny(
      "rdp_host_not_ready",
      serviceUnavailable(
        "هیچ میزبانی آماده‌ی RDP نیست؛ عامل میزبان باید آنلاین و Elevated باشد و listener و گواهی RDP را گزارش دهد.",
        "RDP_HOST_NOT_READY",
      ),
    );
  }
  const allowListReady =
    mode === "remoteapp"
      ? rdpReady.filter(
          (entry) =>
            entry.state !== null &&
            evaluateHostReadiness(entry.state, true, remoteAppProgram).remoteAppReady,
        )
      : rdpReady;
  if (allowListReady.length === 0) {
    const sample = rdpReady[0]!.state!;
    return deny(
      "remoteapp_not_ready",
      conflict(remoteAppFailure(sample, remoteAppProgram), "REMOTEAPP_NOT_READY"),
    );
  }
  const withAccount = allowListReady.filter((entry) => entry.account !== undefined);
  if (withAccount.length === 0) {
    return deny("windows_account_not_ready", accountMissingError(isAssignedDesktop));
  }

  const eligibleForUser = withAccount.filter(
    (entry) => entry.host.owner_user_id === null || entry.host.owner_user_id === input.userId,
  );
  if (eligibleForUser.length === 0) {
    return deny("windows_account_not_ready", accountMissingError(isAssignedDesktop));
  }
  // A user's own ready personal host is preferred over shared organization
  // hosts ("run on my computer"); otherwise shared hosts are load-balanced.
  const preferredOwned = application.host_id
    ? []
    : eligibleForUser.filter((entry) => entry.host.owner_user_id === input.userId);
  const pool = preferredOwned.length > 0 ? preferredOwned : eligibleForUser;
  const candidates: HostCandidate[] = pool.map((entry) => ({
    id: entry.host.id,
    status: "online",
    maintenance: false,
    weight: entry.host.weight,
    activeSessions: activeSessionCounts.get(entry.host.id) ?? 0,
  }));
  const selected = selectHost(candidates, application.host_id);
  const chosen = selected ? pool.find((entry) => entry.host.id === selected.id) : undefined;
  if (!selected || !chosen || !chosen.state || !chosen.account) {
    return deny(
      "pinned_host_not_ready",
      serviceUnavailable("میزبان اختصاصی این برنامه آماده‌ی اجرای RDP نیست", "RDP_HOST_NOT_READY"),
    );
  }

  const state = chosen.state;
  const account = chosen.account;
  const host = chosen.host;
  const nowMs = runtime.now();
  const expiresAt = new Date(nowMs + runtime.signer.ttlSeconds * 1000);
  const sessionId = randomUUID();
  const launchId = randomUUID();
  const jti = randomUUID();
  const binding = {
    sessionId,
    userId: input.userId,
    applicationId: application.id,
    targetId: launchId,
    gatewayId: config.rdpGateway.gatewayId,
  };
  const ticket = runtime.signer.mint(binding, nowMs, jti);

  await withTransaction(db, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `${input.userId}:${application.id}`,
    ]);
    const activeForApp = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM sessions
        WHERE user_id=$1 AND application_id=$2
          AND status IN ('requested','launching','running','disconnected')`,
      [input.userId, application.id],
    );
    if (Number(activeForApp.rows[0]?.count ?? 0) >= application.instance_limit) {
      throw conflict("حداکثر تعداد نشست هم‌زمان این برنامه برای شما باز است", "INSTANCE_LIMIT");
    }
    const activeTotal = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM sessions
        WHERE user_id=$1 AND transport='rdp'
          AND status IN ('requested','launching','running','disconnected')`,
      [input.userId],
    );
    if (Number(activeTotal.rows[0]?.count ?? 0) >= runtime.maxConnectionsPerUser) {
      throw conflict("حداکثر تعداد اتصال‌های هم‌زمان RDP برای شما باز است", "RDP_SESSION_LIMIT");
    }
    if (isAssignedDesktop) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `${host.id}:${account.sid}:desktop`,
      ]);
      const activeDesktop = await client.query(
        `SELECT 1 FROM sessions
          WHERE host_id=$1 AND windows_sid=$2
            AND status IN ('requested','launching','running','disconnected')
          LIMIT 1`,
        [host.id, account.sid],
      );
      if (activeDesktop.rows[0]) {
        throw conflict(
          "دسکتاپ این حساب ویندوزی هم‌اکنون در حال استفاده است؛ ابتدا نشست فعال آن را ببندید.",
          "WINDOWS_DESKTOP_IN_USE",
        );
      }
    }
    await client.query(
      `INSERT INTO sessions
         (id, org_id, user_id, application_id, host_id, status, jti, client_ip, user_agent,
          metadata, windows_sid, transport)
       VALUES ($1,$2,$3,$4,$5,'launching',$6,$7,$8,$9::jsonb,$10,'rdp')`,
      [
        sessionId,
        input.orgId,
        input.userId,
        application.id,
        host.id,
        jti,
        input.ip,
        input.userAgent,
        JSON.stringify({
          policy,
          mode,
          applicationKind: application.kind,
          windowsUserId: runAsUserId,
          assignedDesktop: isAssignedDesktop,
          rdp: {
            launchId,
            hostId: host.id,
            certificateSha256: state.certificate_sha256,
            remoteAppProgram,
          },
        }),
        account.sid,
      ],
    );
    await client.query(
      `INSERT INTO rdp_launches
         (id, org_id, user_id, auth_session_id, application_id, host_id, session_id, jti, mode,
          rdp_host, rdp_port, certificate_sha256, remote_app_program, remote_app_arguments,
          remote_app_working_directory, windows_username, domain, expires_at, windows_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [
        launchId,
        input.orgId,
        input.userId,
        input.authSessionId,
        application.id,
        host.id,
        sessionId,
        jti,
        mode,
        state.address,
        state.rdp_port,
        state.certificate_sha256.toLowerCase(),
        remoteAppProgram,
        remoteAppArguments,
        remoteAppWorkingDirectory,
        account.username,
        account.domain,
        expiresAt,
        runAsUserId,
      ],
    );
  });

  await recordSessionEvent(db, sessionId, "rdp_launch_created", {
    launchId,
    applicationId: application.id,
    hostId: host.id,
    mode,
    runAsUserId,
    assignedDesktop: isAssignedDesktop,
  });
  await recordAudit(db, {
    orgId: input.orgId,
    category: "session",
    actorType: "user",
    actorId: input.userId,
    actorLabel: input.userLabel,
    action: "rdp.ticket_minted",
    objectType: "rdp_launch",
    objectId: launchId,
    ip: input.ip,
    userAgent: input.userAgent,
    detail: {
      applicationId: application.id,
      hostId: host.id,
      sessionId,
      mode,
      gatewayId: config.rdpGateway.gatewayId,
    },
  });

  const destination = formatRdpDestination(state.address, state.rdp_port);
  const sessionToken = config.controlKeys
    ? issueSessionToken({ controlKeys: config.controlKeys }, sessionId, input.userId, input.authSessionId)
    : { token: "", expiresAt: new Date(nowMs + 900_000) };
  const launchPolicy: RdpLaunchPolicy = {
    audio: Boolean(policy.audio),
    microphone: Boolean(policy.microphone),
    webcam: Boolean(policy.webcam),
    printing: Boolean(policy.printing),
    fileTransfer: policy.fileTransfer,
    clipboard: policy.clipboard,
  };
  const response: RdpLaunchResponse = {
    launchId,
    sessionId,
    wsToken: sessionToken.token,
    ticket,
    expiresAt: expiresAt.toISOString(),
    ticketTtlSeconds: runtime.signer.ttlSeconds,
    protocol: "ironrdp",
    wsPath: RDP_CLEANPATH_WS_PATH,
    destination,
    hostName: host.name,
    mode,
    policy: launchPolicy,
    recording: Boolean(policy.sessionRecording),
    credentialHint: {
      username: account.username,
      domain: account.domain,
      isOwnAccount,
    },
    ...(mode === "remoteapp"
      ? {
          remoteApp: {
            program: remoteAppProgram,
            arguments: remoteAppArguments,
            workingDirectory: remoteAppWorkingDirectory,
          },
          wallpaperUrl: `/api/v1/rdp/launches/${launchId}/wallpaper`,
        }
      : {}),
    application: {
      id: application.id,
      name: application.name,
      kind: application.kind,
      icon: application.icon || `/api/v1/portal/applications/${application.id}/icon`,
    },
    capabilities: RDP_GATEWAY_CAPABILITY_TRUTH,
  };

  return { launchId, sessionId, hostId: host.id, jti, expiresAt, response };
}
