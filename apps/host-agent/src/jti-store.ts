import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { restrictFilePermissionsSync } from "./secret-store.js";

/**
 * Durable replay protection for signed launch tickets.
 *
 * The control plane issues every launch ticket with a unique `jti` and a short
 * expiry. The agent must reject the same ticket twice even across an agent
 * restart, so consumed identifiers are kept in a small JSON state file next to
 * the agent config. Expired entries are pruned on every access. A failed write
 * fails the launch closed instead of silently degrading to in-memory state.
 *
 * The file contains only ticket identifiers and expiry timestamps, never ticket
 * bodies, keys, or user data. It is written atomically and given the same
 * best-effort restrictive ACL as the agent config.
 */

interface StoredState {
  version: 1;
  used: Array<[string, number]>;
}

const MAX_ENTRIES = 5000;
const DEFAULT_LIFETIME_MS = 5 * 60_000;

function normalizeExpiry(value: unknown, now: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return now + DEFAULT_LIFETIME_MS;
  // JWT-style `exp` is in seconds; accept milliseconds defensively for callers
  // that pass Date.now() based values.
  return numeric > 1e12 ? Math.floor(numeric) : Math.floor(numeric * 1000);
}

export class JtiStore {
  private readonly used = new Map<string, number>();
  private readonly filePath: string | null;
  private readonly now: () => number;

  constructor(filePath: string | null, now: () => number = Date.now) {
    this.filePath = filePath;
    this.now = now;
    this.load();
  }

  private load(): void {
    if (!this.filePath || !existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as StoredState;
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.used)) throw new Error("unexpected state shape");
      const now = this.now();
      for (const entry of parsed.used) {
        if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "number") continue;
        if (entry[1] > now) this.used.set(entry[0], entry[1]);
      }
    } catch {
      // Fail closed and keep the unreadable file in place so every restart
      // fails until an operator repairs or removes it. Renaming it aside would
      // let the next restart start empty and forget replay history.
      throw new Error("launch-ticket replay state is unreadable; repair or remove the state file to re-enable launches");
    }
  }

  private prune(now = this.now()): void {
    for (const [jti, expiresAt] of this.used) {
      if (expiresAt <= now) this.used.delete(jti);
    }
  }

  has(jti: string): boolean {
    this.prune();
    return this.used.has(jti);
  }

  /**
   * Records a consumed ticket. Returns false for a replay. Throws when the
   * durable state cannot be written so the caller can fail the launch closed.
   */
  consume(jti: string, expiresAt: unknown): boolean {
    const now = this.now();
    this.prune(now);
    if (this.used.has(jti)) return false;
    const previous = new Map(this.used);
    this.used.set(jti, normalizeExpiry(expiresAt, now));
    try {
      this.persist();
    } catch (error) {
      this.used.clear();
      for (const [key, value] of previous) this.used.set(key, value);
      throw error;
    }
    return true;
  }

  private persist(): void {
    if (!this.filePath) return;
    this.prune();
    if (this.used.size > MAX_ENTRIES) {
      const oldest = [...this.used.entries()].sort((a, b) => a[1] - b[1]).slice(0, this.used.size - MAX_ENTRIES);
      for (const [jti] of oldest) this.used.delete(jti);
    }
    const state: StoredState = { version: 1, used: [...this.used.entries()] };
    const serialized = JSON.stringify(state);
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.tmp`;
    try {
      writeFileSync(tempPath, serialized, { encoding: "utf8", mode: 0o600, flag: "w" });
      restrictFilePermissionsSync(tempPath);
      renameSync(tempPath, this.filePath);
    } catch (error) {
      try {
        unlinkSync(tempPath);
      } catch {
        /* ignore */
      }
      throw error;
    }
    restrictFilePermissionsSync(this.filePath);
  }

  /** Test/diagnostic view of the live (unexpired) entries. */
  size(): number {
    this.prune();
    return this.used.size;
  }
}
