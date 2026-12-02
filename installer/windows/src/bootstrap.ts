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

const VERSION = "0.1.0";

interface Options {
  command: "check" | "create-database" | "migrate" | "seed" | "help" | "version";
  databaseUrl?: string;
  adminEmail?: string;
  adminPasswordFile?: string;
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
    "",
    "Options:",
    "  --database-url <url>        PostgreSQL connection URL (or DATABASE_URL).",
    "  --admin-email <email>       Initial administrator email (with --seed).",
    "  --admin-password-file <p>   File containing the initial password (with --seed).",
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
      case "--database-url":
        options.databaseUrl = take(i, arg);
        i++;
        break;
      case "--admin-email":
        options.adminEmail = take(i, arg);
        i++;
        break;
      case "--admin-password-file":
        options.adminPasswordFile = take(i, arg);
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
  if (!options.adminEmail) throw new Error("--admin-email is required with --seed");
  if (!options.adminPasswordFile) throw new Error("--admin-password-file is required with --seed");
  let password = await readFile(options.adminPasswordFile, "utf8");
  await rm(options.adminPasswordFile, { force: true }).catch(() => undefined);
  password = password.replace(/\r?\n$/, "");
  if (password.length < 12) throw new Error("The initial administrator password must be at least 12 characters");
  const db = createDb(connectionString);
  try {
    const result = await seedDatabase(db, {
      adminEmail: options.adminEmail,
      adminPassword: password,
      orgName: options.orgName,
    });
    console.log(`SEED_OK org=${result.orgId} email=${result.adminEmail} created=${result.createdAdmin}`);
  } finally {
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
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("ERROR " + message.replace(/\s+/g, " ").trim());
  process.exitCode = 1;
});
