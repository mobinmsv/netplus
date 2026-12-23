import type { LdapGroupRoleMapping } from "@netplus/shared";

/**
 * API-internal directory types. The shared package owns the wire schemas;
 * this file describes the LDAP client seam so the adapter can be tested with
 * a fake client and the route can be wired without a network.
 */

/** Normalized provider settings; the bind password is deliberately separate. */
export interface LdapRuntimeSettings {
  id: string;
  orgId: string;
  name: string;
  enabled: boolean;
  url: string;
  baseDn: string;
  bindDn: string;
  userFilter: string;
  groupAttribute: string;
  uniqueIdAttribute: string;
  displayNameAttribute: string;
  groupRoleMap: LdapGroupRoleMapping[];
  jitProvisioning: boolean;
  startTls: boolean;
  tlsVerify: boolean;
  connectTimeoutMs: number;
  operationTimeoutMs: number;
}

export interface LdapProviderRow {
  id: string;
  org_id: string;
  provider_type: string;
  name: string;
  enabled: boolean;
  url: string;
  base_dn: string;
  bind_dn: string;
  bind_password_encrypted: string | null;
  user_filter: string;
  group_attribute: string;
  unique_id_attribute: string;
  display_name_attribute: string;
  group_role_map: unknown;
  jit_provisioning: boolean;
  start_tls: boolean;
  tls_verify: boolean;
  connect_timeout_ms: number;
  operation_timeout_ms: number;
  last_test_at: Date | null;
  last_test_ok: boolean | null;
  last_error_code: string | null;
  created_at: Date;
  updated_at: Date;
}

/** A directory entry after the adapter has normalized its attributes. */
export interface DirectoryUser {
  /** Stable directory key: configured unique attribute, else the DN. */
  directoryKey: string;
  dn: string;
  username: string;
  displayName: string;
  groups: string[];
}

export type DirectoryAuthErrorCode =
  | "DIRECTORY_UNAVAILABLE"
  | "DIRECTORY_BIND_REJECTED"
  | "DIRECTORY_USER_BIND_REJECTED"
  | "DIRECTORY_USER_AMBIGUOUS"
  | "DIRECTORY_SEARCH_FAILED"
  | "DIRECTORY_ENTRY_INVALID"
  | "DIRECTORY_SETTINGS_INVALID";

export class DirectoryAuthError extends Error {
  constructor(
    public readonly code: DirectoryAuthErrorCode,
    message = "LDAP operation failed",
  ) {
    super(message);
    this.name = "DirectoryAuthError";
  }
}

export interface LdapTlsOptions {
  rejectUnauthorized: boolean;
  minVersion: "TLSv1.2";
}

export interface LdapClientOptions {
  url: string;
  timeout: number;
  connectTimeout: number;
  tlsOptions: LdapTlsOptions;
}

export interface LdapSearchOptions {
  scope: "base" | "sub";
  filter: string;
  attributes: string[];
  sizeLimit: number;
  timeLimit: number;
  derefAliases: "never";
  /** Attributes that must be returned as Buffer (e.g. AD objectGUID). */
  explicitBufferAttributes?: string[];
}

export interface LdapEntryLike {
  dn: string;
  [attribute: string]: string | string[] | Buffer | Buffer[] | undefined;
}

export interface LdapSearchResultLike {
  searchEntries: LdapEntryLike[];
}

/**
 * The small subset of `ldapts` the adapter uses. Tests provide an in-memory
 * implementation so no LDAP server or shared database is required.
 */
export interface LdapClientLike {
  bind(dn: string, password?: string): Promise<void>;
  search(baseDn: string, options: LdapSearchOptions): Promise<LdapSearchResultLike>;
  startTLS?(options: LdapTlsOptions): Promise<void>;
  unbind(): Promise<void>;
}

export type LdapClientFactory = (options: LdapClientOptions) => LdapClientLike;

export interface DirectoryAdapter {
  /** Binds with the service account and reads the base entry. */
  verifyServiceBind(): Promise<void>;
  /** Service bind, escaped user search, then a dedicated user bind. */
  authenticate(login: string, password: string): Promise<DirectoryUser | null>;
}

export type DirectoryAdapterFactory = (
  settings: LdapRuntimeSettings,
  bindPassword: string,
) => DirectoryAdapter;
