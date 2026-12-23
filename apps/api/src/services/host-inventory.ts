/**
 * Host application inventory discovery.
 *
 * A host's installed-application list is collected by the authenticated agent
 * (read-only Uninstall-registry scan) and stored on the host row. Enrollment
 * triggers a scan automatically when the agent connects; the same service
 * backs manual refresh. Inventory is advisory: nothing is auto-published.
 */
import { HostInventorySchema, type AgentToServer } from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { AgentHub } from "./agent-hub.js";
import { recordAudit } from "../lib/audit.js";
import { conflict, notFound } from "../lib/errors.js";

export interface HostInventoryApp {
  name: string;
  executablePath: string;
  version: string;
  publisher: string;
}

export interface HostInventoryScanResult {
  apps: HostInventoryApp[];
  scannedAt: string;
}

export interface ScanHostInventoryInput {
  hostId: string;
  orgId: string;
  trigger: "host_connected" | "manual_refresh";
  actor: { type: "agent" | "user" | "system"; id?: string | null; label?: string | null };
  ip?: string;
  userAgent?: string;
  timeoutMs?: number;
}

export async function scanHostInventory(
  db: Db,
  hub: AgentHub,
  input: ScanHostInventoryInput,
): Promise<HostInventoryScanResult> {
  const host = await db.query<{ id: string }>("SELECT id FROM hosts WHERE id=$1 AND org_id=$2", [
    input.hostId,
    input.orgId,
  ]);
  if (!host.rows[0]) throw notFound("میزبان یافت نشد");
  if (!hub.isOnline(input.hostId)) throw conflict("میزبان آفلاین است", "HOST_OFFLINE");
  let message: Extract<AgentToServer, { type: "inventory.result" }>;
  try {
    message = await hub.requestInventory(input.hostId, input.timeoutMs ?? 20_000);
  } catch (error) {
    throw conflict((error as Error).message || "اسکن برنامه‌های میزبان ناموفق بود", "SCAN_FAILED");
  }
  const parsed = HostInventorySchema.safeParse({ apps: message.apps, scannedAt: message.scannedAt });
  if (!parsed.success) throw conflict("پاسخ فهرست برنامه‌های میزبان نامعتبر است", "SCAN_INVALID");
  const result: HostInventoryScanResult = { apps: parsed.data.apps, scannedAt: parsed.data.scannedAt };
  await db.query("UPDATE hosts SET inventory=$2 WHERE id=$1 AND org_id=$3", [
    input.hostId,
    JSON.stringify(result),
    input.orgId,
  ]);
  await recordAudit(db, {
    orgId: input.orgId,
    category: "admin",
    actorType: input.actor.type,
    actorId: input.actor.id ?? null,
    actorLabel: input.actor.label ?? input.actor.type,
    action: "host.inventory_scanned",
    objectType: "host",
    objectId: input.hostId,
    ip: input.ip ?? "",
    userAgent: input.userAgent ?? "",
    detail: { appCount: result.apps.length, trigger: input.trigger },
  });
  return result;
}
