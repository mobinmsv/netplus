/**
 * Installer-only database bootstrap helper.
 *
 * This file is bundled from the release commit's API sources by
 * installer/windows/build-installers.ps1. It is not part of the product build.
 *
 * Commands:
 *   --check                 Connect and report the server version.
 *   --create-database       Create the database in DATABASE_URL if missing.
 *   --migrate               Apply SQL migrations.
 *   --seed                  Apply migrations and create the first administrator.
 *
 * The administrator password is read from a file, never from the command line,
 * and the file is removed immediately after it is read.
 */
import { readFile, rm } from "node:fs/promises";
import pg from "pg";
import { createDb } from "./apps/api/src/db/index.js";
import { migrate } from "./apps/api/src/db/migrate.js";
import { seedDatabase } from "./apps/api/src/db/seed.js";
import { hashPassword } from "./apps/api/src/lib/crypto.js";
import { recordAudit } from "./apps/api/src/lib/audit.js";

const VERSION = "0.1.0";

interface Options {
  command:
    | "check"
    | "create-database"
    | "migrate"
    | "seed"
    | "list-super-admins"
    | "reset-super-admin"
    | "create-super-admin"
    | "help"
    | "version";
  databaseUrl?: string;
  adminUsername?: string;
  adminPasswordFile?: string;
  userId?: string;
  orgName?: string;
}

function usage(): string {
  return [
    "NetPlus installer database bootstrap " + VERSION,
    "",
    "Usage: node bootstrap.js <command> --database-url <url> [options]",
    "",
    "Commands:",
    "  --check                 Verify the PostgreSQL connection.",
    "  --create-database       Create the database from the URL if it does not exist.",
    "  --migrate               Apply pending SQL migrations.",
    "  --seed                  Apply migrations and create the first administrator.",
    "  --list-super-admins     List super_admin accounts as JSON (no secrets).",
    "  --reset-super-admin     Reset one super_admin account's login and security factors.",
    "  --create-super-admin    Create a new super_admin account.",
    "",
    "Options:",
    "  --database-url <url>        PostgreSQL connection URL (or DATABASE_URL).",
    "  --admin-username <name>     Administrator portal username (admin commands).",
    "  --admin-password-file <p>   File containing the password (seed/admin commands).",
    "  --user-id <uuid>            Target super_admin user (--reset-super-admin).",
    "  --org-name <name>           Organization name (default: NetPlus).",
    "  --help                      Show this help.",
    "  --version                   Print the helper version.",
  ].join("\n");
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    command: "help",
    databaseUrl: process.env.DATABASE_URL,
  };
  const take = (index: number, name: string): string => {
    const value = argv[index + 1];
    if (!value) throw new Error(`Missing value for ${name}`);
    return value;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case "--check":
        options.command = "check";
        break;
      case "--create-database":
        options.command = "create-database";
        break;
      case "--migrate":
        options.command = "migrate";
        break;
      case "--seed":
        options.command = "seed";
        break;
      case "--list-super-admins":
        options.command = "list-super-admins";
        break;
      case "--reset-super-admin":
        options.command = "reset-super-admin";
        break;
      case "--create-super-admin":
        options.command = "create-super-admin";
        break;
      case "--database-url":
        options.databaseUrl = take(i, arg);
        i++;
        break;
      case "--admin-username":
        options.adminUsername = take(i, arg);
        i++;
        break;
      case "--admin-password-file":
        options.adminPasswordFile = take(i, arg);
        i++;
        break;
      case "--user-id":
        options.userId = take(i, arg);
        i++;
        break;
      case "--org-name":
        options.orgName = take(i, arg);
        i++;
        break;
      case "--help":
      case "-h":
        options.command = "help";
        break;
      case "--version":
        options.command = "version";
        break;
      default:
        if (arg.startsWith("--")) throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

function requireUrl(value: string | undefined): string {
  if (!value) throw new Error("--database-url (or DATABASE_URL) is required");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("The database URL is not a valid URL");
  }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
    throw new Error("The database URL must use postgres:// or postgresql://");
  }
  return value;
}

function databaseName(connectionString: string): string {
  const url = new URL(connectionString);
  const name = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!name || name.includes("/")) throw new Error("The database URL must include exactly one database name");
  return name;
}

function adminUrlFor(connectionString: string, database: string): string {
  const url = new URL(connectionString);
  url.pathname = "/" + database;
  return url.toString();
}

function quoteIdentifier(name: string): string {
  return '"' + name.replaceAll('"', '""') + '"';
}

async function check(connectionString: string): Promise<void> {
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    const result = await client.query<{ version: string }>("SELECT version()");
    console.log("POSTGRES_OK " + result.rows[0]!.version.split(",")[0]);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function createDatabase(connectionString: string): Promise<void> {
  const name = databaseName(connectionString);
  const candidates = ["postgres", "template1"];
  let lastError: unknown;
  for (const candidate of candidates) {
    const client = new pg.Client({ connectionString: adminUrlFor(connectionString, candidate) });
    try {
      await client.connect();
      const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
      if (existing.rowCount && existing.rowCount > 0) {
        console.log(`DATABASE_EXISTS ${name}`);
        return;
      }
      await client.query(`CREATE DATABASE ${quoteIdentifier(name)}`);
      console.log(`DATABASE_CREATED ${name}`);
      return;
    } catch (error) {
      lastError = error;
    } finally {
      await client.end().catch(() => undefined);
    }
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Could not create database ${name}: ${message}`);
}

async function migrateOnly(connectionString: string): Promise<void> {
  const db = createDb(connectionString);
  try {
    const result = await migrate(db);
    console.log(`MIGRATIONS_APPLIED ${result.applied.length} SKIPPED ${result.skipped.length}`);
  } finally {
    await db.end();
  }
}

async function seed(connectionString: string, options: Options): Promise<void> {
  if (!options.adminUsername) throw new Error("--admin-username is required with --seed");
  if (!options.adminPasswordFile) throw new Error("--admin-password-file is required with --seed");
  let password = await readFile(options.adminPasswordFile, "utf8");
  await rm(options.adminPasswordFile, { force: true }).catch(() => undefined);
  password = password.replace(/\r?\n$/, "");
  if (password.length < 12) throw new Error("The initial administrator password must be at least 12 characters");
  const db = createDb(connectionString);
  try {
    const result = await seedDatabase(db, {
      adminUsername: options.adminUsername,
      adminPassword: password,
      orgName: options.orgName,
    });
    console.log(`SEED_OK org=${result.orgId} username=${result.adminUsername} created=${result.createdAdmin}`);
  } finally {
    await db.end();
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ADMIN_USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,40}$/;

async function readAdminPassword(filePath: string): Promise<string> {
  let password = await readFile(filePath, "utf8");
  await rm(filePath, { force: true }).catch(() => undefined);
  password = password.replace(/\r?\n$/, "");
  if (password.length < 12 || password.length > 256) throw new Error("The administrator password must be 12-256 characters");
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    throw new Error("The administrator password must contain upper-case, lower-case and a digit");
  }
  return password;
}

async function listSuperAdmins(connectionString: string): Promise<void> {
  const db = createDb(connectionString);
  try {
    const rows = await db.query<{
      id: string;
      username: string;
      display_name: string;
      status: string;
      org_id: string;
      org_name: string;
    }>(
      `SELECT DISTINCT u.id, u.username, u.display_name, u.status, u.org_id, o.name AS org_name
         FROM users u
         JOIN user_roles ur ON ur.user_id=u.id
         JOIN roles r ON r.id=ur.role_id AND r.org_id=u.org_id AND r.key='super_admin'
         JOIN organizations o ON o.id=u.org_id
        ORDER BY o.name, u.username`,
    );
    console.log(
      "NETPLUS_SUPER_ADMINS " +
        JSON.stringify({
          admins: rows.rows.map((row) => ({
            id: row.id,
            username: row.username,
            displayName: row.display_name,
            status: row.status,
            orgId: row.org_id,
            orgName: row.org_name,
          })),
        }),
    );
  } finally {
    await db.end();
  }
}

async function validateAdminFields(options: Options, requireAll: boolean): Promise<{ username: string; password: string }> {
  const username = (options.adminUsername ?? "").trim().toLowerCase();
  if (requireAll && !username) throw new Error("--admin-username is required");
  if (username && !ADMIN_USERNAME_PATTERN.test(username)) throw new Error("--admin-username must be 3-40 letters, digits, dot, underscore or hyphen");
  if (!options.adminPasswordFile) throw new Error("--admin-password-file is required");
  const password = await readAdminPassword(options.adminPasswordFile);
  return { username, password };
}

async function resetSuperAdmin(connectionString: string, options: Options, create: boolean): Promise<void> {
  if (!create && (!options.userId || !UUID_PATTERN.test(options.userId))) throw new Error("--user-id is required for --reset-super-admin");
  const fields = await validateAdminFields(options, create);
  const db = createDb(connectionString);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    let targetId = options.userId ?? "";
    let orgId = "";
    if (create) {
      const org = (await client.query<{ id: string }>("SELECT id FROM organizations ORDER BY created_at LIMIT 1")).rows[0];
      if (!org) throw new Error("No organization exists; run the installer/seed first");
      orgId = org.id;
      const role = (
        await client.query<{ id: string }>("SELECT id FROM roles WHERE org_id=$1 AND key='super_admin'", [orgId])
      ).rows[0];
      if (!role) throw new Error("super_admin role is missing; run --migrate/--seed first");
      const passwordHash = await hashPassword(fields.password);
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO users (org_id, username, display_name, password_hash, status, must_change_password, totp_enabled, totp_secret)
         VALUES ($1,$2,'مدیر سامانه',$3,'active',false,false,null) RETURNING id`,
        [orgId, fields.username, passwordHash],
      );
      targetId = inserted.rows[0]!.id;
      await client.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [targetId, role.id]);
      await client.query("INSERT INTO user_preferences (user_id, locale) VALUES ($1,'fa') ON CONFLICT DO NOTHING", [targetId]);
      await recordAudit(client, {
        orgId,
        category: "security",
        severity: "warning",
        actorType: "system",
        actorLabel: "local-admin",
        action: "super_admin.created",
        objectType: "user",
        objectId: targetId,
        detail: { username: fields.username },
      });
    } else {
      const target = (
        await client.query<{ id: string; org_id: string; username: string; is_super_admin: boolean }>(
          `SELECT u.id, u.org_id, u.username,
                  EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
                          WHERE ur.user_id=u.id AND r.org_id=u.org_id AND r.key='super_admin') AS is_super_admin
             FROM users u WHERE u.id=$1 FOR UPDATE`,
          [targetId],
        )
      ).rows[0];
      if (!target) throw new Error("Target user was not found");
      if (!target.is_super_admin) throw new Error("Target user is not a super_admin");
      orgId = target.org_id;
      const passwordHash = await hashPassword(fields.password);
      const username = fields.username || target.username;
      await client.query(
        `UPDATE users
            SET username=$2, password_hash=$3, status='active', must_change_password=false,
                failed_login_count=0, locked_until=null, totp_enabled=false, totp_secret=null,
                totp_last_step=null, session_epoch=session_epoch+1, updated_at=now()
          WHERE id=$1`,
        [targetId, username, passwordHash],
      );
      await client.query("UPDATE auth_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", [targetId]);
      await client.query("DELETE FROM trusted_device_challenges WHERE user_id=$1", [targetId]);
      await client.query("DELETE FROM trusted_devices WHERE user_id=$1", [targetId]);
      await client.query("DELETE FROM webauthn_challenges WHERE user_id=$1", [targetId]);
      await client.query("DELETE FROM webauthn_credentials WHERE user_id=$1", [targetId]);
      await client.query("DELETE FROM mfa_recovery_codes WHERE user_id=$1", [targetId]);
      await recordAudit(client, {
        orgId,
        category: "security",
        severity: "warning",
        actorType: "system",
        actorLabel: "local-admin",
        action: "super_admin.reset",
        objectType: "user",
        objectId: targetId,
        detail: { username, clearedTotpPasskeysTrustedDevices: true },
      });
    }
    await client.query("COMMIT");
    console.log("NETPLUS_ADMIN_RESET " + JSON.stringify({ ok: true, userId: targetId, orgId }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await db.end();
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.command === "help") {
    console.log(usage());
    return;
  }
  if (options.command === "version") {
    console.log(VERSION);
    return;
  }
  const connectionString = requireUrl(options.databaseUrl);
  switch (options.command) {
    case "check":
      await check(connectionString);
      break;
    case "create-database":
      await createDatabase(connectionString);
      break;
    case "migrate":
      await migrateOnly(connectionString);
      break;
    case "seed":
      await seed(connectionString, options);
      break;
    case "list-super-admins":
      await listSuperAdmins(connectionString);
      break;
    case "reset-super-admin":
      await resetSuperAdmin(connectionString, options, false);
      break;
    case "create-super-admin":
      await resetSuperAdmin(connectionString, options, true);
      break;
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("ERROR " + message.replace(/\s+/g, " ").trim());
  process.exitCode = 1;
});
