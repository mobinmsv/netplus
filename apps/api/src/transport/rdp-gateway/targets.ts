/**
 * Server-side RDP target model and launch authorization.
 *
 * A target is always loaded from the database by id and organization. The
 * browser supplies only a target id; it can never supply a host, port,
 * username, password, certificate, security mode or display geometry.
 *
 * Deny by default: a target with no application binding is not launchable, and
 * the linked application's normal deny-by-default assignment policy (including
 * explicit deny and schedules) is evaluated for the requesting user.
 */
import type { Db } from "../../db/index.js";
import { evaluateAccessForUser } from "../../services/authorization.js";
import type {
  RdpCertificateMode,
  RdpExecutionMode,
  RdpSecurityMode,
  RdpTargetSummary,
} from "../../../../../packages/shared/src/rdp.js";
import { RdpGatewayError } from "./errors.js";
import type { GatewayTicketBinding } from "./gateway-ticket.js";
import type { RdpCredential, RdpTargetConfig } from "./guacd-params.js";

export const RDP_TARGET_COLUMNS = `id, org_id, host_id, application_id, name, rdp_host, rdp_port,
  domain, username, security, certificate_mode, certificate_fingerprints,
  execution_mode, remote_app_program, remote_app_arguments,
  remote_app_working_directory, width, height, dpi, enabled, created_at, updated_at`;

export interface RdpTargetRow {
  id: string;
  org_id: string;
  host_id: string;
  application_id: string | null;
  name: string;
  rdp_host: string;
  rdp_port: number;
  domain: string;
  username: string;
  security: RdpSecurityMode;
  certificate_mode: RdpCertificateMode;
  certificate_fingerprints: string[];
  execution_mode: RdpExecutionMode;
  remote_app_program: string;
  remote_app_arguments: string;
  remote_app_working_directory: string;
  width: number;
  height: number;
  dpi: number;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface RdpAssignmentDecision {
  readonly allowed: boolean;
  readonly reason: string;
  /** Effective (merged/tightened) application policy, when available. */
  readonly policy: unknown;
}

export interface RdpTargetStore {
  findTarget(orgId: string, targetId: string): Promise<RdpTargetRow | null>;
  listTargets(orgId: string): Promise<RdpTargetRow[]>;
  evaluateAssignment(
    orgId: string,
    userId: string,
    applicationId: string,
    now?: Date,
  ): Promise<RdpAssignmentDecision>;
}

export function createDbRdpTargetStore(db: Db): RdpTargetStore {
  return {
    async findTarget(orgId, targetId) {
      const result = await db.query<RdpTargetRow>(
        `SELECT ${RDP_TARGET_COLUMNS} FROM rdp_targets WHERE id=$1 AND org_id=$2`,
        [targetId, orgId],
      );
      return result.rows[0] ?? null;
    },
    async listTargets(orgId) {
      const result = await db.query<RdpTargetRow>(
        `SELECT ${RDP_TARGET_COLUMNS} FROM rdp_targets
          WHERE org_id=$1 AND enabled=true ORDER BY name`,
        [orgId],
      );
      return result.rows;
    },
    async evaluateAssignment(orgId, userId, applicationId, now = new Date()) {
      try {
        const { decision } = await evaluateAccessForUser(
          db,
          orgId,
          userId,
          applicationId,
          now,
        );
        return {
          allowed: decision.allowed,
          reason: decision.reason,
          policy: decision.policy,
        };
      } catch {
        // A missing/disabled application is a denial, not a 500. Do not leak
        // whether the id exists.
        return {
          allowed: false,
          reason: "assignment_unavailable",
          policy: {},
        };
      }
    },
  };
}

export function toRdpTargetConfig(row: RdpTargetRow): RdpTargetConfig {
  return {
    id: row.id,
    host: row.rdp_host,
    port: row.rdp_port,
    username: row.username,
    ...(row.domain ? { domain: row.domain } : {}),
    security: row.security,
    certificateMode: row.certificate_mode,
    certificateFingerprints: row.certificate_fingerprints,
    mode: row.execution_mode,
    ...(row.execution_mode === "remoteapp" && row.remote_app_program
      ? {
          remoteApp: {
            program: row.remote_app_program,
            ...(row.remote_app_arguments ? { args: row.remote_app_arguments } : {}),
            ...(row.remote_app_working_directory
              ? { directory: row.remote_app_working_directory }
              : {}),
          },
        }
      : {}),
    width: row.width,
    height: row.height,
    dpi: row.dpi,
  };
}

export function toRdpTargetSummary(row: RdpTargetRow): RdpTargetSummary {
  return {
    id: row.id,
    name: row.name,
    hostId: row.host_id,
    applicationId: row.application_id,
    executionMode: row.execution_mode,
    width: row.width,
    height: row.height,
    enabled: row.enabled,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export type RdpTargetDenialReason =
  | "target_not_found"
  | "target_disabled"
  | "target_not_assigned"
  | "assignment_denied"
  | "assignment_unavailable";

export class RdpTargetDeniedError extends RdpGatewayError {
  readonly reason: RdpTargetDenialReason;

  constructor(reason: RdpTargetDenialReason) {
    super("rdp_target_denied", "RDP target is not available");
    this.name = "RdpTargetDeniedError";
    this.reason = reason;
  }
}

export interface AuthorizeRdpTargetInput {
  readonly store: RdpTargetStore;
  readonly orgId: string;
  readonly userId: string;
  readonly sessionId: string;
  readonly targetId: string;
  readonly gatewayId: string;
  readonly now?: Date;
}

export interface AuthorizedRdpTarget {
  readonly row: RdpTargetRow;
  readonly config: RdpTargetConfig;
  readonly binding: GatewayTicketBinding;
  readonly policy: unknown;
}

/** Ordered, fail-closed checks. Every denial is a typed reason for audit. */
export async function authorizeRdpTarget(
  input: AuthorizeRdpTargetInput,
): Promise<AuthorizedRdpTarget> {
  const row = await input.store.findTarget(input.orgId, input.targetId);
  if (!row) throw new RdpTargetDeniedError("target_not_found");
  if (!row.enabled) throw new RdpTargetDeniedError("target_disabled");
  if (!row.application_id) {
    // A target without an application assignment is configuration-in-progress,
    // never an implicit "everyone may launch".
    throw new RdpTargetDeniedError("target_not_assigned");
  }
  const decision = await input.store.evaluateAssignment(
    input.orgId,
    input.userId,
    row.application_id,
    input.now,
  );
  if (!decision.allowed) {
    throw new RdpTargetDeniedError(
      decision.reason === "assignment_unavailable"
        ? "assignment_unavailable"
        : "assignment_denied",
    );
  }

  return {
    row,
    config: toRdpTargetConfig(row),
    binding: {
      sessionId: input.sessionId,
      userId: input.userId,
      applicationId: row.application_id,
      targetId: row.id,
      gatewayId: input.gatewayId,
    },
    policy: decision.policy,
  };
}

/** Resolves the RDP credential on the server. Never accepts browser input. */
export type RdpCredentialResolver = (
  target: RdpTargetConfig,
) => RdpCredential | null | Promise<RdpCredential | null>;

/**
 * No credential source is wired in this increment. Until an operator supplies
 * a vault or a server-side secret store, every real launch fails closed with
 * `rdp_credential_unavailable` instead of prompting the browser.
 */
export const noRdpCredential: RdpCredentialResolver = () => null;
