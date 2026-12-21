import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../apps/api/src/app.js";
import type { RuntimeConfig } from "../../apps/api/src/config.js";
import { createDb, type Db } from "../../apps/api/src/db/index.js";
import { seedDatabase } from "../../apps/api/src/db/seed.js";
import { generateTemporaryPassword, hashPassword } from "../../apps/api/src/lib/crypto.js";
import type { AgentHub } from "../../apps/api/src/services/agent-hub.js";
import { launchApplication } from "../../apps/api/src/services/sessions.js";
import { assertCsrf, clientIp, requirePasswordCurrent, userAgent } from "../../apps/api/src/auth/context.js";
import { badRequest, serviceUnavailable } from "../../apps/api/src/lib/errors.js";
import type { NotificationTransport } from "../../apps/api/src/services/notifications.js";
import type { UpdateKeyRing } from "../../apps/api/src/services/updates.js";
import type { DirectoryAdapterFactory } from "../../apps/api/src/auth/directory/types.js";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5432/netplus_test";

export interface TestServer {
  app: FastifyInstance;
  db: Db;
  config: RuntimeConfig;
  hub: AgentHub;
  baseUrl: string;
  orgId: string;
  adminEmail: string;
  adminPassword: string;
  webauthnRpId: string;
  webauthnOrigin: string;
  env: NodeJS.ProcessEnv;
  close: () => Promise<void>;
}

export interface TestServerOptions {
  /** Runs before app.listen so integration tests can add route plugins. */
  beforeListen?: (deps: { app: FastifyInstance; db: Db; config: RuntimeConfig; hub: AgentHub }) => Promise<void>;
  /** Fixed port (and matching PUBLIC_ORIGIN) for browser/WebSocket E2E. */
  listenPort?: number;
  /** Inject a fake notification transport instead of SMTP/webhook. */
  notificationTransport?: NotificationTransport;
  notificationStartMonitor?: boolean;
  notificationProduction?: boolean;
  notificationAllowPrivateWebhook?: boolean;
  updateKeyRing?: UpdateKeyRing;
  updateEnv?: NodeJS.ProcessEnv;
  updateAllowHttpArtifactUrl?: boolean;
  /** Test-only LDAP client seam instead of a real directory server. */
  directoryAdapterFactory?: DirectoryAdapterFactory;
}

export async function createTestServer(extraEnv: NodeJS.ProcessEnv = {}, options: TestServerOptions = {}): Promise<TestServer> {
  if (!/_test(?:\?|$)/.test(TEST_DB)) {
    throw new Error(`Refusing to run destructive tests against ${TEST_DB}; database name must end in _test`);
  }
  // Serialize destructive test-suite setup across processes. Without this,
  // two agents or two vitest invocations can drop the schema while the other
  // run is mid-test, producing non-deterministic 401/500 failures.
  const locker = new pg.Client({ connectionString: TEST_DB });
  await locker.connect();
  await locker.query("SET lock_timeout = '300s'");
  await locker.query("SELECT pg_advisory_lock(hashtext('netplus_test_suite'))");
  try {
    await locker.query("DROP SCHEMA IF EXISTS public CASCADE");
    await locker.query("CREATE SCHEMA public");
  } catch (error) {
    await locker.query("SELECT pg_advisory_unlock(hashtext('netplus_test_suite'))").catch(() => undefined);
    await locker.end().catch(() => undefined);
    throw error;
  }

  const keyDir = await mkdtemp(join(tmpdir(), "netplus-test-keys-"));
  const env = {
    NODE_ENV: "test",
    PORT: "8080",
    HOST: "127.0.0.1",
    PUBLIC_ORIGIN: options.listenPort ? `http://127.0.0.1:${options.listenPort}` : "http://127.0.0.1:5173",
    DATABASE_URL: TEST_DB,
    SESSION_TTL_HOURS: "12",
    SESSION_SECRET: `test-session-secret-${randomUUID()}`,
    LOGIN_RATE_LIMIT_PER_MINUTE: "1000",
    CONTROL_KEY_DIR: keyDir,
    RECORDING_DIR: join(keyDir, "recordings"),
    RECORDING_MAX_MB: "256",
    RECORDING_FPS: "30",
    FILE_TRANSFER_DIR: join(keyDir, "transfers"),
    FILE_TRANSFER_MAX_MB: "8",
    FILE_TRANSFER_SESSION_QUOTA_MB: "32",
    FILE_TRANSFER_RETENTION_MINUTES: "60",
    WEBAUTHN_RP_ID: "localhost",
    WEBAUTHN_ORIGIN: "http://localhost:5173",
    TRUST_PROXY: "false",
    SEED_ADMIN_EMAIL: "admin@netplus.test",
    SEED_ADMIN_PASSWORD: "TestAdmin!2026",
    LOG_LEVEL: "silent",
    ...extraEnv,
  };
  const db = createDb(TEST_DB);
  const { app, config, hub } = await buildApp({
    db,
    env,
    runMigrations: true,
    withStatic: false,
    logger: false,
    notificationTransport: options.notificationTransport,
    notificationStartMonitor: options.notificationStartMonitor,
    notificationProduction: options.notificationProduction,
    notificationAllowPrivateWebhook: options.notificationAllowPrivateWebhook,
    updateKeyRing: options.updateKeyRing,
    updateEnv: options.updateEnv,
    updateAllowHttpArtifactUrl: options.updateAllowHttpArtifactUrl,
    directoryAdapterFactory: options.directoryAdapterFactory,
  });
  if (options.beforeListen) await options.beforeListen({ app, db, config, hub });
  // Test-only route for the retired agent/WGC session modules: product flows
  // now launch RDP through /api/v1/portal/applications/:id/launch, while these
  // legacy integration tests continue to exercise the dormant backend.
  app.post("/api/v1/__test/legacy/portal/applications/:id/launch", async (req, reply) => {
    const auth = requirePasswordCurrent(req);
    assertCsrf(req);
    const org = (
      await db.query<{ maintenance_mode: boolean }>(
        "SELECT maintenance_mode FROM organizations WHERE id=$1",
        [auth.user.orgId],
      )
    ).rows[0];
    if (org?.maintenance_mode && !auth.user.roleKeys.includes("super_admin")) {
      throw serviceUnavailable("سامانه در حال تعمیرات است؛ اجرای برنامه موقتاً غیرفعال است", "MAINTENANCE_MODE");
    }
    const params = req.params as { id: string };
    const body =
      req.body === undefined || req.body === null
        ? {}
        : (req.body as { monitorId?: unknown });
    if (typeof body !== "object" || Array.isArray(body)) {
      throw badRequest("داده‌ی ارسالی معتبر نیست");
    }
    for (const key of Object.keys(body)) {
      if (key !== "monitorId") throw badRequest("داده‌ی ارسالی معتبر نیست");
    }
    if (
      body.monitorId !== undefined &&
      (typeof body.monitorId !== "number" ||
        !Number.isInteger(body.monitorId) ||
        body.monitorId < 0 ||
        !Number.isSafeInteger(body.monitorId))
    ) {
      throw badRequest("داده‌ی ارسالی معتبر نیست");
    }
    const result = await launchApplication(db, config, hub, {
      orgId: auth.user.orgId,
      userId: auth.user.id,
      userLabel: auth.user.email,
      applicationId: params.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      authSessionId: auth.sessionId,
      ...(body.monitorId !== undefined ? { monitorId: body.monitorId } : {}),
    });
    return reply.code(201).send({
      sessionId: result.session.id,
      status: "launching",
      wsToken: result.sessionToken,
      wsTokenExpiresAt: result.sessionTokenExpiresAt.toISOString(),
      application: {
        id: result.application.id,
        name: result.application.name,
        kind: result.application.kind,
      },
    });
  });
  await app.listen({ port: options.listenPort ?? 0, host: "127.0.0.1" });
  const address = app.server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not expose a TCP address");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const seeded = await seedDatabase(db, {
    adminEmail: "admin@netplus.test",
    adminPassword: "TestAdmin!2026",
    orgName: "Test Organization",
  });
  // Test-only convenience: the bootstrap password is known and strong, and we
  // do not want the forced-change gate to mask authorization tests.
  await db.query("UPDATE users SET must_change_password=false WHERE email=$1", ["admin@netplus.test"]);
  return {
    app,
    db,
    config,
    hub,
    baseUrl,
    orgId: seeded.orgId,
    adminEmail: "admin@netplus.test",
    adminPassword: "TestAdmin!2026",
    webauthnRpId: config.webauthnRpId,
    webauthnOrigin: config.webauthnOrigins[0]!,
    env,
    close: async () => {
      await app.close();
      await new Promise((resolve) => setTimeout(resolve, 250));
      await db.end();
      await rm(keyDir, { recursive: true, force: true }).catch(() => undefined);
      await locker.query("SELECT pg_advisory_unlock(hashtext('netplus_test_suite'))").catch(() => undefined);
      await locker.end().catch(() => undefined);
    },
  };
}

export async function createUserViaAdmin(
  admin: import("./http.js").TestClient,
  input: {
    email: string;
    displayName: string;
    roleId: string;
    password?: string;
    groupIds?: string[];
    mustChangePassword?: boolean;
  },
): Promise<string> {
  const result = await admin.post<{ id: string; error?: { code?: string } }>("/api/v1/admin/users", {
    email: input.email,
    username: input.email.split("@")[0],
    displayName: input.displayName,
    password: input.password,
    roleId: input.roleId,
    groupIds: input.groupIds ?? [],
    status: "active",
    mustChangePassword: input.mustChangePassword ?? false,
  });
  // Most integration tests exercise unrelated features and do not enroll a
  // Windows host. The product now requires an eligible host for user creation,
  // so this fixture seeds the same portal rows directly in that isolated case
  // (no Windows account exists until a host-eligible login).
  if (result.status === 409 && result.data?.error?.code === "WINDOWS_HOST_UNAVAILABLE") {
    return seedPortalUserWithoutHost(input);
  }
  admin.expectOk(result);
  return result.data.id;
}

async function seedPortalUserWithoutHost(input: {
  email: string;
  displayName: string;
  roleId: string;
  password?: string;
  groupIds?: string[];
}): Promise<string> {
  const client = new pg.Client({ connectionString: TEST_DB });
  await client.connect();
  try {
    const org = await client.query<{ id: string }>("SELECT id FROM organizations ORDER BY created_at ASC LIMIT 1");
    const orgId = org.rows[0]?.id;
    if (!orgId) throw new Error("no organization seeded for portal user fixture");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO users (org_id, email, username, display_name, password_hash, status, must_change_password)
       VALUES ($1,$2,$3,$4,$5,'active',false) RETURNING id`,
      [
        orgId,
        input.email.toLowerCase(),
        input.email.split("@")[0],
        input.displayName,
        await hashPassword(input.password ?? generateTemporaryPassword()),
      ],
    );
    const id = inserted.rows[0]!.id;
    await client.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)", [id, input.roleId]);
    for (const groupId of input.groupIds ?? []) {
      await client.query("INSERT INTO group_members (group_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [
        groupId,
        id,
      ]);
    }
    await client.query("INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
    return id;
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function createApplication(
  admin: import("./http.js").TestClient,
  input: {
    name: string;
    executablePath: string;
    kind?: "application" | "desktop";
    policy?: Record<string, unknown>;
    instanceLimit?: number;
    hostId?: string | null;
  },
): Promise<string> {
  const result = await admin.post<{ id: string }>("/api/v1/admin/applications", {
    name: input.name,
    description: `${input.name} test application`,
    kind: input.kind ?? "application",
    executablePath: input.kind === "desktop" ? "" : input.executablePath,
    arguments: "",
    workingDirectory: "",
    environment: {},
    icon: "",
    category: "Test",
    hostId: input.hostId ?? null,
    enabled: true,
    instanceLimit: input.instanceLimit ?? 2,
    sessionTimeoutSeconds: 3600,
    idleTimeoutSeconds: 1800,
    reuseSessions: false,
    policy: input.policy ?? {},
    schedule: null,
  });
  admin.expectOk(result);
  return result.data.id;
}

export async function assign(
  admin: import("./http.js").TestClient,
  applicationId: string,
  principalType: "user" | "group",
  principalId: string,
  effect: "allow" | "deny" = "allow",
  policyOverrides: Record<string, unknown> = {},
): Promise<string> {
  const result = await admin.post<{ id: string }>(`/api/v1/admin/applications/${applicationId}/assignments`, {
    applicationId,
    principalType,
    principalId,
    effect,
    policyOverrides,
  });
  admin.expectOk(result);
  return result.data.id;
}

export async function setPasswordDirect(db: Db, userId: string, password: string): Promise<void> {
  await db.query("UPDATE users SET password_hash=$2, must_change_password=false WHERE id=$1", [userId, await hashPassword(password)]);
}
