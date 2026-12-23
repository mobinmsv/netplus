import "dotenv/config";
import { SYSTEM_ROLES, type SystemRoleKey } from "@netplus/shared";
import { loadConfig } from "../config.js";
import { createDb } from "./index.js";
import { migrate } from "./migrate.js";
import { generateTemporaryPassword, hashPassword } from "../lib/crypto.js";

export interface SeedResult {
  orgId: string;
  adminUsername: string;
  adminPassword?: string;
  createdAdmin: boolean;
}

export async function seedDatabase(
  db: ReturnType<typeof createDb>,
  options: { adminUsername: string; adminPassword?: string; orgName?: string },
): Promise<SeedResult> {
  await migrate(db);
  let org = (await db.query<{ id: string }>("SELECT id FROM organizations ORDER BY created_at LIMIT 1")).rows[0];
  let orgId: string;
  if (!org) {
    const inserted = await db.query<{ id: string }>(
      "INSERT INTO organizations (name, slug, primary_color, theme) VALUES ($1,$2,$3,$4) RETURNING id",
      [options.orgName ?? "NetPlus", "netplus", "#7fb9ff", "lapis"],
    );
    orgId = inserted.rows[0]!.id;
  } else {
    orgId = org.id;
  }

  // Idempotent system-role seeding.
  for (const [key, role] of Object.entries(SYSTEM_ROLES)) {
    await db.query(
      `INSERT INTO roles (org_id, key, name, description, permissions, is_system)
       VALUES ($1,$2,$3,$4,$5,true)
       ON CONFLICT (org_id, key) DO UPDATE SET name=excluded.name, description=excluded.description, permissions=excluded.permissions, is_system=true`,
      [orgId, key as SystemRoleKey, role.name, role.description, [...role.permissions]],
    );
  }

  const adminRole = (await db.query<{ id: string }>("SELECT id FROM roles WHERE org_id=$1 AND key='super_admin'", [orgId])).rows[0]!;
  const existingAdmin = (
    await db.query<{ id: string }>("SELECT id FROM users WHERE org_id=$1 ORDER BY created_at LIMIT 1", [orgId])
  ).rows[0];
  if (existingAdmin) {
    return { orgId, adminUsername: options.adminUsername, createdAdmin: false };
  }

  const generated = !options.adminPassword;
  const password = options.adminPassword ?? generateTemporaryPassword();
  const passwordHash = await hashPassword(password);
  const username = options.adminUsername.trim().toLowerCase() || "admin";
  const admin = await db.query<{ id: string }>(
    `INSERT INTO users (org_id, username, display_name, password_hash, status, must_change_password)
     VALUES ($1,$2,'مدیر سامانه',$3,'active',false) RETURNING id`,
    [orgId, username, passwordHash],
  );
  await db.query("INSERT INTO user_roles (user_id, role_id) VALUES ($1,$2)", [admin.rows[0]!.id, adminRole.id]);
  await db.query("INSERT INTO user_preferences (user_id, locale) VALUES ($1,'fa') ON CONFLICT DO NOTHING", [admin.rows[0]!.id]);
  return { orgId, adminUsername: username, adminPassword: generated ? password : undefined, createdAdmin: true };
}
