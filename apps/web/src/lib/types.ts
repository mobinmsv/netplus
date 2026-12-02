import type { Permission, ApplicationPolicy } from "@netplus/shared";

export interface User {
  id: string;
  orgId: string;
  email: string;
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

export interface ActiveSession {
  id: string;
  status: string;
  created_at: string;
  connected_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  metadata: Record<string, unknown>;
  application_name: string;
  application_kind: string;
  host_name: string;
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
  created_at: string;
  connected_at: string | null;
  ended_at: string | null;
  last_heartbeat_at: string | null;
  end_reason: string | null;
  pid: number | null;
  client_ip: string;
  metadata: Record<string, unknown>;
  user_name: string;
  user_email: string;
  application_name: string;
  application_kind: string;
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
}

export type { Permission };
