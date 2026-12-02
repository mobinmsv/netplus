import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JtiStore } from "../../apps/host-agent/src/jti-store.js";

const temps: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "netplus-jti-"));
  temps.push(dir);
  return dir;
}

afterEach(async () => {
  while (temps.length) await rm(temps.pop()!, { recursive: true, force: true }).catch(() => undefined);
});

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const expIn = (seconds: number): number => Math.floor(NOW / 1000) + seconds;

describe("launch-ticket replay store", () => {
  it("persists a consumed jti and rejects a replay after a simulated restart", async () => {
    const dir = await tempDir();
    const path = join(dir, "agent.json.jti.json");
    const now = () => NOW;

    const first = new JtiStore(path, now);
    expect(first.has("jti-1")).toBe(false);
    expect(first.consume("jti-1", expIn(60))).toBe(true);
    expect(first.has("jti-1")).toBe(true);
    expect(first.consume("jti-1", expIn(60))).toBe(false);

    const raw = await readFile(path, "utf8");
    expect(raw).toContain("jti-1");
    expect(raw).not.toContain("PRIVATE KEY");
    if (process.platform !== "win32") {
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    }

    // New process / new instance: the ticket must still be recognized.
    const restarted = new JtiStore(path, now);
    expect(restarted.has("jti-1")).toBe(true);
    expect(restarted.consume("jti-1", expIn(60))).toBe(false);
  });

  it("prunes expired identifiers so the state file stays small", async () => {
    const dir = await tempDir();
    const path = join(dir, "agent.jti.json");
    let clock = NOW;
    const store = new JtiStore(path, () => clock);
    expect(store.consume("short-lived", expIn(1))).toBe(true);
    expect(store.consume("long-lived", expIn(600))).toBe(true);
    expect(store.size()).toBe(2);

    clock += 5_000;
    expect(store.has("short-lived")).toBe(false);
    expect(store.has("long-lived")).toBe(true);
    expect(store.size()).toBe(1);
    // Persisting the pruned state happens on the next consume.
    expect(store.consume("new-ticket", expIn(600))).toBe(true);
    const raw = await readFile(path, "utf8");
    expect(raw).not.toContain("short-lived");
    expect(raw).toContain("long-lived");
    expect(raw).toContain("new-ticket");
  });

  it("fails closed on every restart when the replay state is corrupt", async () => {
    const dir = await tempDir();
    const path = join(dir, "agent.jti.json");
    await writeFile(path, "{not json", "utf8");
    expect(() => new JtiStore(path)).toThrow(/unreadable/);
    expect(() => new JtiStore(path)).toThrow(/unreadable/);
    expect(await readFile(path, "utf8")).toBe("{not json");
  });

  it("works without a file path (in-memory for isolated tests/development)", () => {
    const store = new JtiStore(null, () => NOW);
    expect(store.consume("jti-x", expIn(60))).toBe(true);
    expect(store.has("jti-x")).toBe(true);
    expect(store.consume("jti-x", expIn(60))).toBe(false);
  });
});
