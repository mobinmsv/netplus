import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  NETWORK_SETTINGS_CODES,
  NetworkSettingsError,
  validateNetworkSettings,
  type NetworkSettingsInput,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import {
  assertCsrf,
  clientIp,
  requirePermission,
  userAgent,
} from "../auth/context.js";
import { ApiError, parseBody, serviceUnavailable } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import {
  applyNetworkSettings,
  loadNetworkSettings,
  saveNetworkSettings,
  type NetworkApplyAdapter,
} from "../services/network-settings.js";

const EmptySchema = z.object({}).strict();

function input(body: unknown): NetworkSettingsInput {
  try {
    return validateNetworkSettings(body);
  } catch (error) {
    if (error instanceof NetworkSettingsError)
      throw new ApiError(400, error.code, error.message);
    throw error;
  }
}

/**
 * Admin-editable network plan. A save persists values only; `POST /apply` is
 * the single explicit action that writes the restricted config file and it
 * fails closed when no apply adapter (NETPLUS_NETWORK_CONFIG_FILE) exists.
 * No route opens a runtime port or touches Windows Firewall/Defender.
 */
export async function registerAdminNetworkSettingsRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; adapter: NetworkApplyAdapter | null },
): Promise<void> {
  const { db, config, adapter } = deps;
  const base = "/api/v1/admin/network-settings";

  app.get(base, async (req, reply) => {
    const auth = requirePermission(req, "settings.read");
    const record = await loadNetworkSettings(db, config, auth.user.orgId);
    return reply.send({
      ...record,
      apply: adapter
        ? { available: true, target: adapter.describe() }
        : { available: false, target: null },
      firewall: {
        managedByApi: false,
        note: "باز کردن پورت و قاعده‌ی فایروال فقط با اسکریپت نصب/آزمایشگاه و پس از تأیید مدیر انجام می‌شود.",
      },
    });
  });

  app.put(base, async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    const body = input(req.body);
    const before = await loadNetworkSettings(db, config, auth.user.orgId);
    const saved = await saveNetworkSettings(db, auth.user.orgId, body, {
      id: auth.user.id,
      label: auth.user.username,
    });
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      action: "admin.network_settings_updated",
      objectType: "network_settings",
      objectId: auth.user.orgId,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { before: before.settings, after: saved },
    });
    return reply.send({ saved: true, settings: saved });
  });

  app.post(`${base}/apply`, async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    parseBody(EmptySchema, req.body ?? {});
    const current = await loadNetworkSettings(db, config, auth.user.orgId);
    const actor = {
      orgId: auth.user.orgId,
      category: "admin" as const,
      severity: "warning" as const,
      actorType: "user" as const,
      actorId: auth.user.id,
      actorLabel: auth.user.username,
      ip: clientIp(req),
      userAgent: userAgent(req),
    };
    try {
      const result = await applyNetworkSettings(adapter, current.settings);
      await recordAudit(db, {
        ...actor,
        action: "admin.network_settings_applied",
        objectType: "network_settings",
        objectId: auth.user.orgId,
        detail: {
          settings: current.settings,
          target: result.target,
          changedKeys: result.changedKeys,
          // Writing the file does not rebind this process; the service must
          // be restarted by the deployment supervisor.
          restartRequired: true,
        },
      });
      return reply.send({ written: true, restartRequired: true, ...result });
    } catch (error) {
      const code =
        error instanceof NetworkSettingsError
          ? error.code
          : NETWORK_SETTINGS_CODES.applyFailed;
      await recordAudit(db, {
        ...actor,
        action: "admin.network_settings_apply_failed",
        objectType: "network_settings",
        objectId: auth.user.orgId,
        detail: { code },
      });
      if (error instanceof NetworkSettingsError)
        throw serviceUnavailable(error.message, error.code);
      throw error;
    }
  });
}
