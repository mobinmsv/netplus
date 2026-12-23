import type { Permission, ApplicationPolicy, MonitorInfo } from "@netplus/shared";

export interface User {
  id: string;
  orgId: string;
  username: string;
  displayName: string;
  status: string;
  mustChangePassword: boolean;
  totpEnabled: boolean;
  roleKeys: string[];
  permissions: string[];
}

export interface PortalApplication {
  id: string;
  name: string;
  description: string;
  category: string;
  kind: "application" | "desktop";
  icon: string;
  hostId: string | null;
  policy: ApplicationPolicy;
  favorite: boolean;
}

export interface WebAuthnCredential {
  id: string;
  label: string;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface TrustedDevice {
  id: string;
  label: string;
  status: "active" | "revoked";
  createdAt: string;
  lastUsedAt: string | null;
}

export interface OidcStatus {
  configured: boolean;
  providerName: string | null;
  startUrl: string | null;
}

export interface OidcIdentity {
  id: string;
  providerName: string;
  issuer: string;
  linkedAt: string;
  lastLoginAt: string | null;
}

export interface AdminOidcSettings {
  configured: boolean;
  providerName: string | null;
  issuer: string | null;
  clientId: string | null;
  redirectUri: string | null;
  scopes: string[];
  defaultRole: string | null;
  autoProvision: boolean;
  autoProvisionDefault: boolean;
  linkedIdentities: number;
}

export interface ActiveSession {
  id: string;
  status: string;
  transport?: "agent" | "rdp";
  created_at: string;
  connected_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  metadata: Record<string, unknown>;
  application_id?: string | null;
  application_name: string;
  application_icon?: string | null;
  application_category?: string | null;
  application_kind: string;
  host_name: string;
}

export interface SessionFileTransfer {
  id: string;
  direction: "upload" | "download";
  filename: string;
  sizeBytes: number;
  status: "pending" | "in_progress" | "completed" | "failed" | "cancelled";
  sha256: string | null;
  error: string | null;
  overwrite: boolean;
  remotePath: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface SessionFilesResponse {
  transfers: SessionFileTransfer[];
  session: { id: string; status: string; hostOnline: boolean };
  policy: {
    fileTransfer: "disabled" | "upload" | "download" | "both";
    allowedDirectories: string[];
    allowedExtensions: string[];
    fileSizeLimitMb: number;
  };
  accessRevoked: boolean;
  limits: { maxFileSizeMb: number; sessionQuotaMb: number; retentionMinutes: number };
}

export interface SharedFolderSummary {
  id: string;
  name: string;
  visibility: "org" | "restricted";
  ownerId: string;
  role: "read" | "write";
  quotaBytes: number;
  usedBytes: number;
  fileCount: number;
  createdAt: string;
}

export interface SharedFile {
  id: string;
  name: string;
  sizeBytes: number;
  sha256: string | null;
  status: "uploading" | "ready" | "rejected" | "failed";
  error: string | null;
  uploaderId: string;
  createdAt: string;
  updatedAt: string;
}

export interface SharedFolderLimits {
  maxFileSizeMb: number;
  folderQuotaMb: number;
  orgQuotaMb: number;
  trashRetentionDays: number;
}

export interface SharedFoldersResponse {
  folders: SharedFolderSummary[];
  limits: SharedFolderLimits;
}

export interface SharedFolderFilesResponse {
  folder: SharedFolderSummary;
  files: SharedFile[];
  limits: SharedFolderLimits;
}

export interface SessionDisplayResponse {
  monitors: MonitorInfo[];
  monitorId: number | null;
  applicationKind: "application" | "desktop";
  canSwitch: boolean;
}

export interface AdminApplication {
  id: string;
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
  desktop_user_id?: string | null;
  host_name: string | null;
  enabled: boolean;
  instance_limit: number;
  session_timeout_seconds: number;
  idle_timeout_seconds: number;
  reuse_sessions: boolean;
  policy: Partial<ApplicationPolicy>;
  schedule: { days: number[]; start: string; end: string; timezone: string } | null;
  assignment_count: number;
  active_sessions: number;
  created_at: string;
  updated_at: string;
}

export interface HostIsolationHealth {
  mode: string;
  status: string;
  code: string | null;
  fileBoundary: string;
  appLockerPolicy: string;
  wdacPolicy: string;
  checks: { id: string; ok: boolean; code?: string; detail?: string }[];
}

export interface HostRdpReadiness {
  hostId: string;
  online: boolean;
  address: string;
  port: number;
  certificateSha256: string;
  managementElevated: boolean;
  remoteAppSyncOk: boolean;
  remoteAppSyncedPaths: string[];
  remoteAppSyncError: string | null;
  rdpError: string | null;
  reportedAt: string | null;
  rdpReady: boolean;
  remoteAppReady: boolean;
}

export interface HostRow {
  id: string;
  name: string;
  hostname: string;
  os: string;
  version: string;
  status: string;
  maintenance: boolean;
  weight: number;
  last_seen_at: string | null;
  connected_at: string | null;
  active_sessions: number;
  online: boolean;
  inventoryCount: number;
  inventoryScannedAt?: string | null;
  owner_user_id?: string | null;
  owner_name?: string | null;
  owner_username?: string | null;
  isolation?: { reported: boolean; health: HostIsolationHealth | null };
  rdpReadiness?: HostRdpReadiness | null;
}

export interface InventoryApp {
  name: string;
  executablePath: string;
  version: string;
  publisher: string;
}

export interface PortalComputer {
  id: string;
  name: string;
  hostname: string;
  os: string;
  version: string;
  online: boolean;
  maintenance: boolean;
  connectedAt: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  inventoryCount: number;
  inventoryScannedAt: string | null;
  windowsAccountReady: boolean;
  activeSessions: number;
  rdpReadiness: HostRdpReadiness | null;
}

export interface AuditEvent {
  id: string;
  category: string;
  severity: string;
  actor_type: string;
  actor_id: string | null;
  actor_label: string;
  action: string;
  object_type: string | null;
  object_id: string | null;
  ip: string;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface SessionRow {
  id: string;
  status: string;
  transport?: "agent" | "rdp";
  created_at: string;
  connected_at: string | null;
  ended_at: string | null;
  last_heartbeat_at: string | null;
  end_reason: string | null;
  pid: number | null;
  client_ip: string;
  metadata: Record<string, unknown>;
  user_name: string;
  user_username: string;
  application_name: string;
  application_kind: string;
  application_icon?: string | null;
  application_category?: string | null;
  host_name: string;
}

export interface Overview {
  counts: {
    users: number;
    applications: number;
    groups: number;
    hosts: number;
    hostsOnline: number;
    hostsMaintenance: number;
    activeSessions: number;
    failedLogins24h: number;
    criticalEvents24h: number;
  };
  sessionsByStatus: { status: string; count: string }[];
  recentAudit: AuditEvent[];
  recentSessions: { id: string; status: string; created_at: string; user_name: string; application_name: string; host_name: string }[];
  topApplications: { name: string; launches: number }[];
  hosts: { id: string; name: string; status: string; maintenance: boolean; online: boolean }[];
  serverTime: string;
  version: string;
}

export interface Branding {
  organizationName: string;
  logoUrl: string;
  primaryColor: string;
  theme: string;
  defaultLocale: string;
  announcement: string;
  maintenanceMode: boolean;
  footerText: string;
  footerUrl: string;
  footerLogoUrl: string;
  loginTitle: string;
  loginSubtitle: string;
  bootTitle: string;
  bootSubtitle: string;
  copyrightText: string;
}

export type { Permission };

export interface SessionPrintJob {
  id: string;
  transferId: string | null;
  documentName: string;
  status: string;
  pages: number | null;
  sizeBytes: number;
  createdAt: string;
}

export interface SessionPrintResponse {
  jobs: SessionPrintJob[];
  limits: { maxPages: number; maxImageBytes: number };
}

export interface HostFolderGrant {
  id: string;
  label: string;
  access: "read" | "write";
  createdAt: string;
}

export interface HostFolderEntry {
  name: string;
  type: "file" | "directory";
  size: number | null;
  modifiedAt: string;
}

export interface HostFolderEntriesResponse {
  path: string;
  entries: HostFolderEntry[];
  truncated: boolean;
}
