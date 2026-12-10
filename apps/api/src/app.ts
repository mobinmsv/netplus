import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import fastifyStatic from "@fastify/static";
import type { Db } from "./db/index.js";
import { createDb } from "./db/index.js";
import { migrate } from "./db/migrate.js";
import { loadConfig, type RuntimeConfig } from "./config.js";
import { loadOrCreateControlKeys } from "./lib/crypto.js";
import { ApiError } from "./lib/errors.js";
import { getAuthContext } from "./auth/context.js";
import { AgentHub } from "./services/agent-hub.js";
import { startSessionSweeper } from "./services/sessions.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerAuthDeviceRoutes } from "./routes/auth-devices.js";
import { registerDirectoryAuthRoutes } from "./routes/auth-directory.js";
import { registerAdminDirectoryRoutes } from "./routes/admin-directory.js";
import type { DirectoryAdapterFactory } from "./auth/directory/types.js";
import { registerOidcRoutes } from "./routes/auth-oidc.js";
import { registerWebAuthnRoutes } from "./routes/auth-webauthn.js";
import { registerPortalRoutes } from "./routes/portal.js";
import { registerPortalWindowsRoutes } from "./routes/portal-windows.js";
import { registerAdminIdentityRoutes } from "./routes/admin-identity.js";
import { registerApplicationRoutes } from "./routes/admin-applications.js";
import { registerHostRoutes } from "./routes/hosts.js";
import { registerHostPairingRoutes } from "./routes/host-pairings.js";
import { registerAdminSessionRoutes } from "./routes/admin-sessions.js";
import { registerFileTransferRoutes } from "./routes/file-transfers.js";
import { registerSharedFolderRoutes } from "./routes/shared-folders.js";
import { registerAdminHostFolderRoutes } from "./routes/admin-host-folders.js";
import { registerPortalHostFolderRoutes } from "./routes/portal-host-folders.js";
import { registerPrintRoutes } from "./routes/print-jobs.js";
import { stopAllWebRtc } from "./transport/webrtc/registry.js";
import { registerAuditRoutes } from "./routes/audit.js";
import { registerNotificationRoutes } from "./routes/notifications.js";
import type { NotificationTransport } from "./services/notifications.js";
import { registerUpdateRoutes } from "./routes/updates.js";
import type { UpdateKeyRing } from "./services/updates.js";
import { registerRdpRoutes } from "./routes/rdp.js";
import { registerSystemRoutes } from "./routes/system.js";
import { registerGateway } from "./ws/gateway.js";
import { startFileTransferSweeper } from "./services/file-transfer.js";
import { startSharedFolderSweeper } from "./services/shared-folders.js";
import { createGeoResolver } from "./security/geo.js";
import { NetworkAccessService } from "./security/network-access.js";
import { registerAdminSecurityNetworkRoutes } from "./routes/admin-security-network.js";
import { registerAdminSecurityHoursRoutes } from "./routes/admin-security-hours.js";
import { registerAdminSecurityDenialRoutes } from "./routes/admin-security-denials.js";
import { registerAdminSecurityDeviceRoutes } from "./routes/admin-security-devices.js";
import { registerAdminSecurityEndpointRoutes } from "./routes/admin-security-endpoint.js";
import { registerAdminNetworkSettingsRoutes } from "./routes/admin-network-settings.js";
import { createNetworkApplyAdapterFromEnv } from "./services/network-settings.js";

export interface BuildAppOptions {
  db?: Db;
  env?: NodeJS.ProcessEnv;
  runMigrations?: boolean;
  withStatic?: boolean;
  logger?: boolean;
  /** Test-only injection; production uses the default SMTP/HTTP transport. */
  notificationTransport?: NotificationTransport;
  notificationStartMonitor?: boolean;
  notificationProduction?: boolean;
  notificationAllowPrivateWebhook?: boolean;
  /** Test-only update key ring; production reads NETPLUS_UPDATE_PUBLIC_KEYS. */
  updateKeyRing?: UpdateKeyRing;
  updateEnv?: NodeJS.ProcessEnv;
  updateAllowHttpArtifactUrl?: boolean;
  /** Test-only LDAP client seam; production uses the real ldapts client. */
  directoryAdapterFactory?: DirectoryAdapterFactory;
}

export interface AppBundle {
  app: FastifyInstance;
  db: Db;
  config: RuntimeConfig;
  hub: AgentHub;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<AppBundle> {
  const baseConfig = loadConfig(options.env ?? process.env);
  const keys = await loadOrCreateControlKeys(baseConfig.keyDir);
  const config: RuntimeConfig = { ...baseConfig, controlKeys: keys };
  const db = options.db ?? createDb(config.DATABASE_URL);
  const ownsDb = !options.db;
  if (options.runMigrations ?? true) await migrate(db);

  const app = Fastify({
    logger:
      options.logger === false || config.isTest
        ? false
        : {
            level: config.LOG_LEVEL,
            redact: {
              paths: [
                "req.headers.authorization",
                "req.headers.cookie",
                "res.headers['set-cookie']",
                "req.query.code",
                "req.query.state",
                "req.query.error_description",
                "*.password",
                "*.totp",
                "*.challenge",
                "*.credential",
                "*.credentialID",
                "*.publicKey",
                "*.id_token",
                "*.access_token",
                "*.refresh_token",
                "*.code_verifier",
                "*.client_secret",
              ],
              censor: "[redacted]",
            },
          },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
    requestIdHeader: "x-request-id",
    disableRequestLogging: true,
  });

  const hub = new AgentHub();
  const startedAt = Date.now();
  const geoResolver = await createGeoResolver({ mmdbPath: config.geoipMmdbPath });
  const networkAccess = new NetworkAccessService(db, config, geoResolver);

  await app.register(cookie);
  await app.register(cors, {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const allowed = new Set([config.PUBLIC_ORIGIN]);
      if (!config.isProduction) {
        allowed.add("http://localhost:5173");
        allowed.add("http://127.0.0.1:5173");
      }
      callback(null, allowed.has(origin));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["content-type", "x-csrf-token", "authorization", "x-request-id"],
    exposedHeaders: ["x-request-id"],
  });
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "script-src": ["'self'"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "img-src": ["'self'", "data:", "blob:"],
        "font-src": ["'self'", "data:"],
        // Only the portal origin may be contacted. A bare ws:/wss: source
        // would let injected script exfiltrate data to any WebSocket host.
        "connect-src": ["'self'", config.PUBLIC_ORIGIN, config.PUBLIC_ORIGIN.replace(/^http/, "ws")],
        "object-src": ["'none'"],
        "frame-ancestors": ["'none'"],
        "base-uri": ["'self'"],
        // `upgrade-insecure-requests` is correct behind HTTPS but breaks every
        // asset on a plain-HTTP LAN install by rewriting it to https://.
        "upgrade-insecure-requests": config.secureCookies ? [] : null,
      },
    },
    // HSTS on a plain-HTTP origin is both ignored and harmful; only send it
    // when the deployment actually terminates TLS.
    strictTransportSecurity: config.secureCookies
      ? { maxAge: 31_536_000, includeSubDomains: true }
      : false,
    crossOriginEmbedderPolicy: false,
  });
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: "1 minute",
    allowList: (req) => req.url === "/health",
    keyGenerator: (req) => req.ip,
    errorResponseBuilder: () => ({ statusCode: 429, code: "RATE_LIMITED", message: "درخواست‌های بیش از حد؛ کمی بعد دوباره تلاش کنید" }),
  });
  // A 4K JPEG frame can exceed 2 MB; a rejected frame closed the whole socket.
  await app.register(websocket, { options: { maxPayload: 8 * 1024 * 1024 } });
  // Raw file bodies. Fastify default JSON parsers stay untouched; this parser
  // only accepts application/octet-stream and hands the route a stream so we
  // can hash and cap bytes while writing to the spool instead of buffering a
  // potentially large file in memory.
  app.addContentTypeParser(
    "application/octet-stream",
    { bodyLimit: Math.max(config.fileTransferMaxMb, config.sharedFileMaxMb) * 1024 * 1024 },
    (_req, payload, done) => {
      done(null, payload);
    },
  );

  app.decorateRequest("auth", null);
  app.addHook("preHandler", async (req) => {
    if (req.url.startsWith("/api/") || req.url.startsWith("/ws/")) {
      try {
        req.auth = await getAuthContext(req, db, config);
      } catch (error) {
        req.log.debug({ err: error }, "auth context load failed");
        req.auth = null;
      }
    }
  });

  // SEC-002/SEC-003: every authenticated API/WS request and the password
  // login are checked against the organization's access policy. The hook is
  // registered before the routes so it covers all of them.
  app.addHook("preHandler", networkAccess.guard);

  // Authenticated API payloads contain identity, policy and session data.
  // Never let a browser or intermediary cache them.
  app.addHook("onSend", async (req, reply, payload) => {
    if (req.url.startsWith("/api/")) reply.header("cache-control", "no-store");
    return payload;
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, details: error.details, requestId: req.id },
      });
    }
    const code = (error as { code?: string }).code;
    if (code === "23505") {
      return reply.code(409).send({ error: { code: "CONFLICT", message: "این مقدار از قبل ثبت شده است", requestId: req.id } });
    }
    if (code === "23503") {
      return reply.code(409).send({ error: { code: "IN_USE", message: "این مورد به داده‌های دیگری وابسته است", requestId: req.id } });
    }
    if ((error as { statusCode?: number }).statusCode === 429) {
      return reply.code(429).send({ error: { code: "RATE_LIMITED", message: "درخواست‌های بیش از حد", requestId: req.id } });
    }
    if ((error as { statusCode?: number }).statusCode && (error as { statusCode: number }).statusCode < 500) {
      return reply.code((error as { statusCode: number }).statusCode).send({
        error: { code: "BAD_REQUEST", message: "درخواست معتبر نیست", requestId: req.id },
      });
    }
    req.log.error({ err: error }, "unhandled request error");
    return reply.code(500).send({
      error: { code: "INTERNAL_ERROR", message: "خطای داخلی سرور رخ داد", requestId: req.id },
    });
  });

  const deps = { db, config, hub };
  await registerAuthRoutes(app, deps);
  await registerAuthDeviceRoutes(app, deps);
  await registerDirectoryAuthRoutes(app, { ...deps, adapterFactory: options.directoryAdapterFactory });
  await registerAdminDirectoryRoutes(app, { ...deps, adapterFactory: options.directoryAdapterFactory });
  await registerOidcRoutes(app, deps);
  await registerWebAuthnRoutes(app, deps);
  await registerPortalRoutes(app, deps);
  await registerPortalWindowsRoutes(app, deps);
  await registerAdminIdentityRoutes(app, deps);
  await registerApplicationRoutes(app, deps);
  await registerHostRoutes(app, deps);
  await registerHostPairingRoutes(app, deps);
  await registerAdminSessionRoutes(app, deps);
  await registerFileTransferRoutes(app, deps);
  await registerSharedFolderRoutes(app, deps);
  await registerAdminHostFolderRoutes(app, deps);
  await registerPortalHostFolderRoutes(app, deps);
  await registerPrintRoutes(app, deps);
  await registerAuditRoutes(app, deps);
  await registerNotificationRoutes(app, {
    ...deps,
    transport: options.notificationTransport,
    startMonitor: options.notificationStartMonitor,
    production: options.notificationProduction,
    allowPrivateWebhook: options.notificationAllowPrivateWebhook,
  });
  await registerUpdateRoutes(app, {
    db,
    config,
    keyRing: options.updateKeyRing,
    env: options.updateEnv,
    allowHttpArtifactUrl: options.updateAllowHttpArtifactUrl,
  });
  await registerRdpRoutes(app, { db, config });
  await registerAdminSecurityNetworkRoutes(app, { networkAccess });
  await registerAdminSecurityHoursRoutes(app, { db });
  await registerAdminSecurityDenialRoutes(app, { db });
  await registerAdminSecurityDeviceRoutes(app, { db, config });
  await registerAdminSecurityEndpointRoutes(app);
  await registerAdminNetworkSettingsRoutes(app, {
    db,
    config,
    adapter: createNetworkApplyAdapterFromEnv(options.env ?? process.env),
  });
  await registerSystemRoutes(app, { ...deps, startedAt });
  await registerGateway(app, deps);

  const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));
  const withStatic = options.withStatic ?? true;
  if (withStatic && existsSync(resolve(webDist, "index.html"))) {
    await app.register(fastifyStatic, { root: webDist, prefix: "/", wildcard: true });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/") || req.url.startsWith("/ws/") || req.url === "/health" || req.url === "/metrics") {
        return reply.code(404).send({ error: { code: "NOT_FOUND", message: "مسیر یافت نشد", requestId: req.id } });
      }
      if (req.method !== "GET") return reply.code(404).send({ error: { code: "NOT_FOUND", message: "مسیر یافت نشد" } });
      return reply.sendFile("index.html");
    });
  } else {
    app.setNotFoundHandler((req, reply) =>
      reply.code(404).send({ error: { code: "NOT_FOUND", message: "مسیر یافت نشد", requestId: req.id } }),
    );
  }

  const sweeper = startSessionSweeper(db, hub);
  const transferSweeper = startFileTransferSweeper(db, config);
  const sharedSweeper = startSharedFolderSweeper(db, config);
  app.addHook("onClose", async () => {
    clearInterval(sweeper);
    clearInterval(transferSweeper);
    clearInterval(sharedSweeper);
    stopAllWebRtc();
    hub.shutdown();
    if (ownsDb) await db.end();
  });

  return { app, db, config, hub };
}
