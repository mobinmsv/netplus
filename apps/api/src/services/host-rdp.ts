/**
 * Host RDP state and automatic RemoteApp allow-list synchronization.
 *
 * The RDP destination is derived from the authenticated host-agent connection
 * and the certificate pin comes from the agent's local RDP listener probe.
 * The browser never supplies either value. Every app/host change re-syncs the
 * published program list through the elevated host agent.
 */
import type { Db } from "../db/index.js";
import type { AgentHub } from "./agent-hub.js";
import { recordAudit } from "../lib/audit.js";
import type { RemoteAppSyncEntry } from "@netplus/shared";
import { HOST_RDP_CERT_PATTERN } from "@netplus/shared";

export interface HostRdpStateRow {
  host_id: string;
  org_id: string;
  address: string;
  rdp_port: number;
  certificate_sha256: string;
  management_elevated: boolean;
  remoteapp_sync_ok: boolean;
  remoteapp_synced_paths: string[] | unknown;
  remoteapp_sync_error: string | null;
  rdp_error: string | null;
  reported_at: Date | null;
  updated_at: Date;
}

export interface HostRdpReadiness {
  readonly hostId: string;
  readonly online: boolean;
  readonly address: string;
  readonly port: number;
  readonly certificateSha256: string;
  readonly managementElevated: boolean;
  readonly remoteAppSyncOk: boolean;
  readonly remoteAppSyncedPaths: readonly string[];
  readonly remoteAppSyncError: string | null;
  readonly rdpError: string | null;
  readonly reportedAt: string | null;
  readonly rdpReady: boolean;
  readonly remoteAppReady: boolean;
}

function syncedPathsOf(row: HostRdpStateRow): string[] {
  return Array.isArray(row.remoteapp_synced_paths)
    ? row.remoteapp_synced_paths.filter((value): value is string => typeof value === "string")
    : [];
}

export function evaluateHostReadiness(
  row: HostRdpStateRow,
  online: boolean,
  applicationPath?: string,
): HostRdpReadiness {
  const paths = syncedPathsOf(row);
  const rdpReady =
    online &&
    !row.rdp_error &&
    row.address.trim().length > 0 &&
    Number.isInteger(row.rdp_port) &&
    row.rdp_port >= 1 &&
    row.rdp_port <= 65535 &&
    HOST_RDP_CERT_PATTERN.test(row.certificate_sha256);
  const normalizedAppPath = applicationPath?.trim().toLowerCase();
  const remoteAppReady =
    rdpReady &&
    row.management_elevated &&
    row.remoteapp_sync_ok &&
    (!normalizedAppPath ||
      paths.some((value) => value.trim().toLowerCase() === normalizedAppPath));
  return {
    hostId: row.host_id,
    online,
    address: row.address,
    port: row.rdp_port,
    certificateSha256: row.certificate_sha256,
    managementElevated: row.management_elevated,
    remoteAppSyncOk: row.remoteapp_sync_ok,
    remoteAppSyncedPaths: paths,
    remoteAppSyncError: row.remoteapp_sync_error,
    rdpError: row.rdp_error,
    reportedAt: row.reported_at ? new Date(row.reported_at).toISOString() : null,
    rdpReady,
    remoteAppReady,
  };
}

export async function loadHostRdpState(db: Db, hostId: string): Promise<HostRdpStateRow | null> {
  const row = await db.query<HostRdpStateRow>(
    "SELECT host_id, org_id, address, rdp_port, certificate_sha256, management_elevated, remoteapp_sync_ok, remoteapp_synced_paths, remoteapp_sync_error, rdp_error, reported_at, updated_at FROM host_rdp_state WHERE host_id=$1",
    [hostId],
  );
  return row.rows[0] ?? null;
}

export async function refreshHostRdpState(
  db: Db,
  hub: AgentHub,
  hostId: string,
): Promise<HostRdpStateRow | null> {
  const host = (
    await db.query<{ id: string; org_id: string }>("SELECT id, org_id FROM hosts WHERE id=$1", [hostId])
  ).rows[0];
  if (!host) return null;
  let ok = false;
  let port = 3389;
  let certificateSha256 = "";
  let managementElevated = false;
  let error: string | null = null;
  try {
    const message = await hub.requestHostRdpInfo(hostId);
    if (message.ok) {
      const candidatePort = Number(message.info.port);
      const candidateCert = String(message.info.certificateSha256 ?? "");
      if (
        Number.isInteger(candidatePort) &&
        candidatePort >= 1 &&
        candidatePort <= 65535 &&
        HOST_RDP_CERT_PATTERN.test(candidateCert)
      ) {
        ok = true;
        port = candidatePort;
        certificateSha256 = candidateCert.toLowerCase();
        managementElevated = message.info.managementElevated === true;
      } else {
        error = "RDP_INFO_INVALID";
      }
    } else {
      error = String(message.error || "RDP_INFO_FAILED").slice(0, 200);
    }
  } catch (cause) {
    error = (cause instanceof Error ? cause.message : "RDP_INFO_FAILED").slice(0, 200);
  }
  const previous = await loadHostRdpState(db, hostId);
  const address = hub.getPeerAddress(hostId) ?? previous?.address ?? "";
  if (!ok) {
    await db.query(
      `INSERT INTO host_rdp_state (host_id, org_id, address, rdp_port, certificate_sha256, management_elevated, rdp_error, reported_at, updated_at)
       VALUES ($1,$2,$3,$4,'',false,$5,now(),now())
       ON CONFLICT (host_id) DO UPDATE SET address=EXCLUDED.address, management_elevated=false,
         certificate_sha256='', rdp_error=EXCLUDED.rdp_error, reported_at=now(), updated_at=now()`,
      [hostId, host.org_id, address, port, error ?? "RDP_INFO_FAILED"],
    );
    return loadHostRdpState(db, hostId);
  }
  await db.query(
    `INSERT INTO host_rdp_state (host_id, org_id, address, rdp_port, certificate_sha256, management_elevated, rdp_error, reported_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,NULL,now(),now())
     ON CONFLICT (host_id) DO UPDATE SET address=EXCLUDED.address, rdp_port=EXCLUDED.rdp_port,
       certificate_sha256=EXCLUDED.certificate_sha256, management_elevated=EXCLUDED.management_elevated,
       rdp_error=NULL, reported_at=now(), updated_at=now()`,
    [hostId, host.org_id, address, port, certificateSha256, managementElevated],
  );
  if (
    previous &&
    previous.certificate_sha256 &&
    previous.certificate_sha256 !== certificateSha256
  ) {
    await recordAudit(db, {
      orgId: host.org_id,
      category: "admin",
      severity: "warning",
      actorType: "agent",
      actorId: hostId,
      actorLabel: hostId,
      action: "host.rdp_certificate_changed",
      objectType: "host",
      objectId: hostId,
      detail: { port, previousFingerprint: previous.certificate_sha256, certificateSha256 },
    }).catch(() => undefined);
  }
  return loadHostRdpState(db, hostId);
}

export async function publishedRemoteAppEntries(
  db: Db,
  orgId: string,
  hostId: string,
): Promise<RemoteAppSyncEntry[]> {
  const rows = await db.query<{ id: string; name: string; executable_path: string }>(
    `SELECT id, name, executable_path FROM applications
      WHERE org_id=$1 AND deleted_at IS NULL AND enabled=true AND kind='application'
        AND (host_id IS NULL OR host_id=$2)
      ORDER BY name LIMIT 512`,
    [orgId, hostId],
  );
  return rows.rows.map((row) => ({
    applicationId: row.id,
    name: row.name,
    executablePath: row.executable_path,
  }));
}

export async function syncRemoteAppsForHost(
  db: Db,
  hub: AgentHub,
  hostId: string,
  orgId: string,
): Promise<HostRdpStateRow | null> {
  const host = (
    await db.query<{ id: string; org_id: string }>("SELECT id, org_id FROM hosts WHERE id=$1 AND org_id=$2", [
      hostId,
      orgId,
    ])
  ).rows[0];
  if (!host) return null;
  const current = await loadHostRdpState(db, hostId);
  if (!hub.isOnline(hostId)) {
    return current;
  }
  if (!current?.management_elevated) {
    await db.query(
      `INSERT INTO host_rdp_state (host_id, org_id, remoteapp_sync_ok, remoteapp_sync_error, updated_at)
       VALUES ($1,$2,false,$3,now())
       ON CONFLICT (host_id) DO UPDATE SET remoteapp_sync_ok=false, remoteapp_sync_error=EXCLUDED.remoteapp_sync_error, updated_at=now()`,
      [hostId, orgId, "BLOCKED_PRIVILEGE: host agent is not elevated"],
    );
    return loadHostRdpState(db, hostId);
  }
  let ok = false;
  let paths: string[] = [];
  let error: string | null = null;
  try {
    const entries = await publishedRemoteAppEntries(db, orgId, hostId);
    const message = await hub.requestRemoteAppSync(hostId, entries);
    const result = message.result;
    ok = result.ok === true;
    paths = Array.isArray(result.syncedPaths) ? result.syncedPaths.filter((v) => typeof v === "string") : [];
    if (!ok) {
      error = result.error
        ? `${result.error.code}: ${result.error.message}`.slice(0, 300)
        : "REMOTEAPP_SYNC_FAILED";
    }
  } catch (cause) {
    error = (cause instanceof Error ? cause.message : "REMOTEAPP_SYNC_FAILED").slice(0, 300);
  }
  await db.query(
    `INSERT INTO host_rdp_state (host_id, org_id, remoteapp_sync_ok, remoteapp_synced_paths, remoteapp_sync_error, updated_at)
     VALUES ($1,$2,$3,$4::jsonb,$5,now())
     ON CONFLICT (host_id) DO UPDATE SET remoteapp_sync_ok=EXCLUDED.remoteapp_sync_ok,
       remoteapp_synced_paths=EXCLUDED.remoteapp_synced_paths, remoteapp_sync_error=EXCLUDED.remoteapp_sync_error,
       updated_at=now()`,
    [hostId, orgId, ok, JSON.stringify(paths), error],
  );
  return loadHostRdpState(db, hostId);
}

export async function syncRemoteAppsForOrg(db: Db, hub: AgentHub, orgId: string): Promise<void> {
  const hosts = await db.query<{ id: string }>("SELECT id FROM hosts WHERE org_id=$1", [orgId]);
  for (const host of hosts.rows) {
    if (!hub.isOnline(host.id)) continue;
    await syncRemoteAppsForHost(db, hub, host.id, orgId).catch(() => undefined);
  }
}

export async function getHostRdpReadiness(
  db: Db,
  hub: AgentHub,
  hostId: string,
  applicationPath?: string,
): Promise<HostRdpReadiness | null> {
  const row = await loadHostRdpState(db, hostId);
  if (!row) return null;
  return evaluateHostReadiness(row, hub.isOnline(hostId), applicationPath);
}

export async function reconcileHostOnConnect(
  db: Db,
  hub: AgentHub,
  hostId: string,
  orgId: string,
): Promise<void> {
  await refreshHostRdpState(db, hub, hostId).catch(() => undefined);
  await syncRemoteAppsForHost(db, hub, hostId, orgId).catch(() => undefined);
}
