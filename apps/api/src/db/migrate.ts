import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import type { Db } from "./index.js";

function findMigrationsDir(): string {
  const candidates = [
    new URL("../../migrations", import.meta.url),
    new URL("../migrations", import.meta.url),
    resolve(process.cwd(), "migrations"),
    resolve(process.cwd(), "apps/api/migrations"),
  ].map((candidate) => (typeof candidate === "string" ? candidate : fileURLToPath(candidate)));
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`Migrations directory not found; checked ${candidates.join(", ")}`);
  return found;
}

const MIGRATIONS_DIR = findMigrationsDir();

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

/**
 * Applies each SQL file once, in lexical order, inside its own transaction.
 * A checksum is stored so edited historical migrations are detected loudly.
 */
export async function migrate(db: Db): Promise<MigrationResult> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];
  const skipped: string[] = [];
  const existing = await db.query<{ version: string; checksum: string }>("SELECT version, checksum FROM schema_migrations");
  const map = new Map(existing.rows.map((r) => [r.version, r.checksum]));
  const { createHash } = await import("node:crypto");
  for (const file of files) {
    const sql = await readFile(join(MIGRATIONS_DIR, file), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    if (map.has(file)) {
      if (map.get(file) !== checksum) {
        throw new Error(`Migration ${file} changed after being applied (checksum mismatch). Create a new migration instead.`);
      }
      skipped.push(file);
      continue;
    }
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)", [file, checksum]);
      await client.query("COMMIT");
      applied.push(file);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
    } finally {
      client.release();
    }
  }
  return { applied, skipped };
}
