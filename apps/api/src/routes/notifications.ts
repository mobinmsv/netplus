import type { FastifyInstance } from "fastify";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requirePermission } from "../auth/context.js";
import { badRequest, parseBody } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import {
  NotificationService,
  NotificationSettingsUpdateSchema,
  NotificationTestSchema,
  sanitizeError,
  type NotificationTransport,
} from "../services/notifications.js";

export interface NotificationRouteDeps {
  db: Db;
  config: RuntimeConfig;
  hub?: Pick<AgentHub, "isOnline">;
  /** Injected by tests; production uses the default SMTP/HTTP transport. */
  transport?: NotificationTransport;
  /** Defaults to false under NODE_ENV=test so suites do not run a background poller. */
  startMonitor?: boolean;
  production?: boolean;
  allowPrivateWebhook?: boolean;
}

/**
 * OPS-007 admin routes and optional background monitor.
 *
 * Integration: the parent registers this once after the other route plugins:
 *
 *   await registerNotificationRoutes(app, deps);
 *
 * `deps` already contains `{ db, config, hub }`; no app.ts edit is required by
 * this module beyond that one registration line.
 */
export async function registerNotificationRoutes(
  app: FastifyInstance,
  deps: NotificationRouteDeps,
): Promise<NotificationService> {
  const { db, config, hub } = deps;
  const service = new NotificationService(db, config, {
    transport: deps.transport,
    hub,
    production: deps.production ?? config.NODE_ENV === "production",
    allowPrivateWebhook: deps.allowPrivateWebhook,
  });

  app.get("/api/v1/admin/notifications", async (req, reply) => {
    const auth = requirePermission(req, "settings.read");
    return reply.send(await service.getView(auth.user.orgId));
  });

  app.patch("/api/v1/admin/notifications", async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    const body = parseBody(NotificationSettingsUpdateSchema, req.body ?? {});
    const saved = await service.saveSettings(auth.user.orgId, body);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "notifications.settings_updated",
      ip: clientIp(req),
      detail: {
        fields: Object.keys(body),
        enabled: saved.enabled,
        emailEnabled: saved.emailEnabled,
        webhookEnabled: saved.webhookEnabled,
        recipients: saved.emailRecipients.length,
        offlineThresholdMinutes: saved.offlineThresholdMinutes,
        cooldownMinutes: saved.cooldownMinutes,
      },
    });
    return reply.send(await service.getView(auth.user.orgId));
  });

  app.post("/api/v1/admin/notifications/test", async (req, reply) => {
    const auth = requirePermission(req, "settings.write");
    assertCsrf(req);
    const body = parseBody(NotificationTestSchema, req.body ?? {});
    if (body.channel !== "email" && body.channel !== "webhook") throw badRequest("کانال اعلان معتبر نیست");
    const result = await service.testSend(auth.user.orgId, body.channel);
    await recordAudit(db, {
      orgId: auth.user.orgId,
      category: "admin",
      severity: result.ok ? "info" : "warning",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: result.ok ? "notifications.test_sent" : "notifications.test_failed",
      ip: clientIp(req),
      detail: {
        channel: result.channel,
        status: result.status,
        deliveries: result.deliveryIds.length,
        error: result.ok ? "" : result.error ?? "unknown",
      },
    });
    return reply.send({
      ok: result.ok,
      status: result.status,
      channel: result.channel,
      deliveryIds: result.deliveryIds,
      ...(result.error ? { error: result.error } : {}),
    });
  });

  const shouldMonitor = deps.startMonitor ?? !config.isTest;
  if (shouldMonitor) {
    const tick = () => {
      void service.runOnce().catch((error: unknown) => {
        // Only the sanitized text is logged; an SMTP/webhook error may echo a
        // capability URL and must never reach the log sink.
        app.log.warn({ error: sanitizeError(error) }, "notification monitor failed");
      });
    };
    const timer = setInterval(tick, service.pollSeconds * 1000);
    timer.unref();
    void service.runOnce().catch((error: unknown) => {
      app.log.warn({ error: sanitizeError(error) }, "notification monitor initial run failed");
    });
    app.addHook("onClose", async () => clearInterval(timer));
  }

  return service;
}
