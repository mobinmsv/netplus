/**
 * Disposable, seeded API used only by the WebAuthn Playwright E2E.
 *
 * - uses a dedicated `_test` database (default `netplus_e2e_test`), never `netplus`
 * - serves the built SPA, so the page origin and the RP ID are real
 * - listens on localhost because browsers reject bare-IP RP IDs
 *
 * Started automatically by `playwright.webauthn.config.ts`, or manually:
 *   pnpm --filter @netplus/web build
 *   node --import tsx scripts/test/webauthn-e2e-server.mts
 */
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { buildApp } from "../../apps/api/src/app.js";
import { createDb } from "../../apps/api/src/db/index.js";
import { seedDatabase } from "../../apps/api/src/db/seed.js";

const root = process.cwd();
const port = Number(process.env.WEBAUTHN_E2E_PORT ?? "8090");
const databaseUrl = process.env.WEBAUTHN_E2E_DATABASE_URL ?? "postgres://postgres@localhost:5432/netplus_e2e_test";
const database = new URL(databaseUrl);
const databaseName = decodeURIComponent(database.pathname.replace(/^\//, ""));

if (!/_test$/.test(databaseName)) {
  throw new Error(`Refusing to run the WebAuthn E2E against ${databaseName}; database name must end in _test`);
}
if (!/^[a-z0-9_]+$/.test(databaseName)) {
  throw new Error(`Unsupported test database name: ${databaseName}`);
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid WEBAUTHN_E2E_PORT: ${process.env.WEBAUTHN_E2E_PORT}`);
}

const adminUrl = new URL(database.toString());
adminUrl.pathname = "/postgres";
const adminDb = new pg.Client({ connectionString: adminUrl.toString() });
await adminDb.connect();
try {
  const exists = await adminDb.query("SELECT 1 FROM pg_database WHERE datname = $1", [databaseName]);
  if (exists.rowCount === 0) {
    await adminDb.query(`CREATE DATABASE "${databaseName}"`);
    console.log(`[webauthn-e2e] created database ${databaseName}`);
  }
} finally {
  await adminDb.end().catch(() => undefined);
}

const dataDir = join(root, ".data", "webauthn-e2e");
rmSync(dataDir, { recursive: true, force: true });

const db = createDb(databaseUrl);
await db.query("DROP SCHEMA IF EXISTS public CASCADE");
await db.query("CREATE SCHEMA public");

const env = {
  NODE_ENV: "development",
  PORT: String(port),
  HOST: "127.0.0.1",
  PUBLIC_ORIGIN: `http://localhost:${port}`,
  DATABASE_URL: databaseUrl,
  SESSION_TTL_HOURS: "2",
  SESSION_SECRET: `webauthn-e2e-${randomUUID()}-${randomUUID()}`,
  LOGIN_RATE_LIMIT_PER_MINUTE: "200",
  CONTROL_KEY_DIR: join(dataDir, "keys"),
  RECORDING_DIR: join(dataDir, "recordings"),
  RECORDING_MAX_MB: "256",
  RECORDING_FPS: "2",
  TRUST_PROXY: "false",
  SEED_ADMIN_USERNAME: "admin",
  SEED_ADMIN_PASSWORD: "E2E!Admin2026",
  LOG_LEVEL: "warn",
  WEBAUTHN_RP_ID: "localhost",
  WEBAUTHN_RP_NAME: "NetPlus E2E",
  WEBAUTHN_ORIGIN: `http://localhost:${port}`,
  WEBAUTHN_CHALLENGE_TTL_SECONDS: "120",
};

const { app } = await buildApp({ db, env, runMigrations: true, withStatic: true, logger: false });
await seedDatabase(db, {
  adminUsername: "admin",
  adminPassword: env.SEED_ADMIN_PASSWORD,
  orgName: "NetPlus WebAuthn E2E",
});
await db.query("UPDATE users SET must_change_password=false WHERE username=$1", ["admin"]);
await app.listen({ port, host: "127.0.0.1" });

console.log(`[webauthn-e2e] ready at http://localhost:${port} (database ${databaseName})`);

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  await app.close().catch(() => undefined);
  await db.end().catch(() => undefined);
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
