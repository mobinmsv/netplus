import { randomUUID } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  NETWORK_SETTINGS_CODES,
  NetworkSettingsError,
  defaultNetworkSettings,
  validateNetworkSettings,
  type NetworkSettingsInput,
  type NetworkSettingsView,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { AppConfig } from "../config.js";

/** Config-file keys this service owns. Every other line is preserved. */
export const NETWORK_CONFIG_KEYS = {
  bindMode: "NETPLUS_BIND_MODE",
  host: "HOST",
  httpPort: "PORT",
  tlsPort: "NETPLUS_TLS_PORT",
  publicOrigin: "PUBLIC_ORIGIN",
  firewallOptIn: "NETPLUS_FIREWALL_OPT_IN",
} as const;

export interface NetworkApplyTarget {
  kind: "config-file";
  path: string;
}

export interface NetworkApplyResult {
  target: NetworkApplyTarget;
  changedKeys: string[];
  backupPath: string | null;
}

export interface NetworkApplyAdapter {
  describe(): NetworkApplyTarget;
  apply(settings: NetworkSettingsInput): Promise<NetworkApplyResult>;
  rollback(): Promise<{ target: NetworkApplyTarget; restoredFrom: string }>;
}

export interface NetworkSettingsRecord {
  settings: NetworkSettingsView;
  configured: boolean;
}

interface NetworkSettingsRow {
  bind_mode: string;
  http_port: number;
  tls_port: number | null;
  public_origin: string;
  firewall_opt_in: boolean;
  updated_at: Date | string;
  updated_by_username: string | null;
}

export async function loadNetworkSettings(
  db: Db,
  config: AppConfig,
  orgId: string,
): Promise<NetworkSettingsRecord> {
  const row = (
    await db.query<NetworkSettingsRow>(
      `SELECT n.bind_mode, n.http_port, n.tls_port, n.public_origin, n.firewall_opt_in,
              n.updated_at, u.username AS updated_by_username
         FROM network_settings n
         LEFT JOIN users u ON u.id = n.updated_by
        WHERE n.org_id = $1`,
      [orgId],
    )
  ).rows[0];
  if (!row) {
    return {
      configured: false,
      settings: {
        ...defaultNetworkSettings({
          host: config.HOST,
          port: config.PORT,
          publicOrigin: config.PUBLIC_ORIGIN,
        }),
        updatedAt: null,
        updatedBy: null,
      },
    };
  }
  const settings = validateNetworkSettings({
    bindMode: row.bind_mode,
    httpPort: Number(row.http_port),
    tlsPort: row.tls_port === null ? null : Number(row.tls_port),
    publicOrigin: row.public_origin,
    firewallOptIn: row.firewall_opt_in,
  });
  return {
    configured: true,
    settings: {
      ...settings,
      updatedAt: new Date(row.updated_at).toISOString(),
      updatedBy: row.updated_by_username,
    },
  };
}

export async function saveNetworkSettings(
  db: Db,
  orgId: string,
  input: unknown,
  actor: { id: string; label: string },
): Promise<NetworkSettingsView> {
  const settings = validateNetworkSettings(input);
  const row = (
    await db.query<{ updated_at: Date | string }>(
      `INSERT INTO network_settings
         (org_id, bind_mode, http_port, tls_port, public_origin, firewall_opt_in, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,now())
       ON CONFLICT (org_id) DO UPDATE SET
         bind_mode=excluded.bind_mode,
         http_port=excluded.http_port,
         tls_port=excluded.tls_port,
         public_origin=excluded.public_origin,
         firewall_opt_in=excluded.firewall_opt_in,
         updated_by=excluded.updated_by,
         updated_at=now()
       RETURNING updated_at`,
      [
        orgId,
        settings.bindMode,
        settings.httpPort,
        settings.tlsPort,
        settings.publicOrigin,
        settings.firewallOptIn,
        actor.id,
      ],
    )
  ).rows[0];
  return {
    ...settings,
    updatedAt: row
      ? new Date(row.updated_at).toISOString()
      : new Date().toISOString(),
    updatedBy: actor.label,
  };
}

export function applyNetworkSettings(
  adapter: NetworkApplyAdapter | null,
  settings: NetworkSettingsInput,
): Promise<NetworkApplyResult> {
  if (!adapter) {
    throw new NetworkSettingsError(
      NETWORK_SETTINGS_CODES.applyUnavailable,
      "پیکربندی خودکار در این نصب فعال نیست؛ فایل تنظیمات را با اسکریپت PowerShell تغییر دهید",
    );
  }
  // Callers pass the persisted view; validate only the contract fields so
  // updatedAt/updatedBy metadata is not rejected by the strict schema.
  const input = validateNetworkSettings({
    bindMode: settings.bindMode,
    httpPort: settings.httpPort,
    tlsPort: settings.tlsPort,
    publicOrigin: settings.publicOrigin,
    firewallOptIn: settings.firewallOptIn,
  });
  return adapter.apply(input);
}

// ---------------------------------------------------------------------------
// Restricted config-file adapter
// ---------------------------------------------------------------------------

function managedValues(settings: NetworkSettingsInput): Map<string, string> {
  return new Map([
    [NETWORK_CONFIG_KEYS.bindMode, settings.bindMode],
    [
      NETWORK_CONFIG_KEYS.host,
      settings.bindMode === "loopback" ? "127.0.0.1" : "0.0.0.0",
    ],
    [NETWORK_CONFIG_KEYS.httpPort, String(settings.httpPort)],
    [
      NETWORK_CONFIG_KEYS.tlsPort,
      settings.tlsPort === null ? "" : String(settings.tlsPort),
    ],
    [NETWORK_CONFIG_KEYS.publicOrigin, settings.publicOrigin],
    [
      NETWORK_CONFIG_KEYS.firewallOptIn,
      settings.firewallOptIn ? "true" : "false",
    ],
  ]);
}

function parseConfig(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (match) values.set(match[1]!, match[2]!.trim());
  }
  return values;
}

/**
 * Line-based merge: managed keys are replaced in place, comments and unknown
 * keys (including secrets that belong to the deployment) are preserved
 * byte-for-byte. The adapter never adds or reads a secret value.
 */
export function mergeNetworkConfigText(
  existing: string,
  settings: NetworkSettingsInput,
): string {
  const values = managedValues(settings);
  const seen = new Set<string>();
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const lines = existing === "" ? [] : existing.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const merged = lines.map((line) => {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (!match || !values.has(match[1]!)) return line;
    const key = match[1]!;
    seen.add(key);
    return `${key}=${values.get(key)}`;
  });
  for (const [key, value] of values) {
    if (!seen.has(key)) merged.push(`${key}=${value}`);
  }
  const text = merged.join(eol);
  return text.endsWith(eol) ? text : `${text}${eol}`;
}

async function atomicWrite(path: string, content: string): Promise<void> {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = join(directory, `.${basename(path)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, content, { encoding: "utf8", mode: 0o600 });
    await chmod(temp, 0o600).catch(() => undefined);
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

export class NetworkConfigFileAdapter implements NetworkApplyAdapter {
  constructor(private readonly path: string) {}

  describe(): NetworkApplyTarget {
    return { kind: "config-file", path: this.path };
  }

  async apply(settings: NetworkSettingsInput): Promise<NetworkApplyResult> {
    const validated = validateNetworkSettings(settings);
    const previous = await readFile(this.path, "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      },
    );
    const backupPath = `${this.path}.netplus-backup`;
    const changedKeys = this.changed(previous, validated);

    if (previous !== null) {
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
      await copyFile(this.path, backupPath);
      await chmod(backupPath, 0o600).catch(() => undefined);
    }

    try {
      const content = mergeNetworkConfigText(previous ?? "", validated);
      const written = parseConfig(content);
      for (const [key, value] of managedValues(validated)) {
        if (written.get(key) !== value) {
          throw new NetworkSettingsError(
            NETWORK_SETTINGS_CODES.applyFailed,
            "نوشتن فایل پیکربندی تأیید نشد",
          );
        }
      }
      await atomicWrite(this.path, content);
    } catch (error) {
      // Roll the previous file back so a failed apply never leaves a partial
      // or unverified configuration behind.
      await this.restore(previous, backupPath).catch(() => undefined);
      throw error;
    }

    return {
      target: this.describe(),
      changedKeys,
      backupPath: previous === null ? null : backupPath,
    };
  }

  async rollback(): Promise<{
    target: NetworkApplyTarget;
    restoredFrom: string;
  }> {
    const backupPath = `${this.path}.netplus-backup`;
    let backup: string;
    try {
      backup = await readFile(backupPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new NetworkSettingsError(
          NETWORK_SETTINGS_CODES.rollbackUnavailable,
          "نسخه‌ی قبلی پیکربندی برای بازگردانی وجود ندارد",
        );
      }
      throw error;
    }
    await atomicWrite(this.path, backup);
    return { target: this.describe(), restoredFrom: backupPath };
  }

  private changed(
    previousText: string | null,
    settings: NetworkSettingsInput,
  ): string[] {
    if (previousText === null)
      return [
        "bindMode",
        "httpPort",
        "tlsPort",
        "publicOrigin",
        "firewallOptIn",
      ];
    const before = parseConfig(previousText);
    const after = managedValues(settings);
    const fields: [string, string][] = [
      ["bindMode", NETWORK_CONFIG_KEYS.bindMode],
      ["httpPort", NETWORK_CONFIG_KEYS.httpPort],
      ["tlsPort", NETWORK_CONFIG_KEYS.tlsPort],
      ["publicOrigin", NETWORK_CONFIG_KEYS.publicOrigin],
      ["firewallOptIn", NETWORK_CONFIG_KEYS.firewallOptIn],
    ];
    return fields
      .filter(([, key]) => (before.get(key) ?? "") !== (after.get(key) ?? ""))
      .map(([field]) => field);
  }

  private async restore(
    previous: string | null,
    backupPath: string,
  ): Promise<void> {
    if (previous === null) {
      await rm(this.path, { force: true });
      return;
    }
    await copyFile(backupPath, this.path);
    await chmod(this.path, 0o600).catch(() => undefined);
  }
}

/**
 * Opt-in only: an operator names the restricted environment file. Without it
 * the apply route fails closed with NETWORK_APPLY_UNAVAILABLE.
 */
export function createNetworkApplyAdapterFromEnv(
  env: NodeJS.ProcessEnv,
): NetworkApplyAdapter | null {
  const path = env.NETPLUS_NETWORK_CONFIG_FILE?.trim();
  return path ? new NetworkConfigFileAdapter(path) : null;
}
