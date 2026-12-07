import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  UpdateApplyError,
  UpdateExecutor,
  loadVerifiedStagedUpdate,
  type ApplyState,
  type InstallerRunner,
  type ServiceController,
  type VerifiedStagedUpdate,
} from "../../apps/host-agent/src/update-apply.js";
import type { StagedUpdateMarker } from "../../apps/host-agent/src/updater.js";
import {
  signUpdateManifest,
  type UpdateKeyRing,
  type UpdateManifest,
  type UnsignedUpdateManifest,
} from "../../packages/shared/src/update-manifest.js";

const ARTIFACT = Buffer.from("netplus host-agent installer payload");
const PREVIOUS_MSI = Buffer.from("previous netplus installer payload");
const NOW = Date.now();
const PUBLISHED = new Date(NOW - 60_000).toISOString();
const EXPIRES = new Date(NOW + 24 * 60 * 60 * 1000).toISOString();
const SERVICE = "NetPlusHostAgent";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const PRIVATE_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const KEY_ID = "update-apply-test-1";
const KEY_RING: UpdateKeyRing = { keys: { [KEY_ID]: PUBLIC_PEM } };

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function workdir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "netplus-update-apply-"));
  tempDirs.push(dir);
  return dir;
}

function signed(overrides: Partial<UnsignedUpdateManifest> = {}): UpdateManifest {
  return signUpdateManifest(
    {
      schemaVersion: 1,
      product: "netplus",
      channel: "stable",
      version: "0.1.1",
      platform: "win32",
      arch: "x64",
      minVersion: "0.1.0",
      rollbackFloor: "0.1.0",
      publishedAt: PUBLISHED,
      expiresAt: EXPIRES,
      artifact: {
        url: "https://updates.example.test/netplus.msi",
        size: ARTIFACT.length,
        sha256: sha256(ARTIFACT),
      },
      keyId: KEY_ID,
      ...overrides,
    },
    PRIVATE_PEM,
  );
}

async function writeStaged(
  stageDir: string,
  manifest: UpdateManifest,
  options: { artifact?: Buffer; installedVersion?: string; marker?: Partial<StagedUpdateMarker> } = {},
): Promise<{ marker: StagedUpdateMarker; markerPath: string; artifactPath: string }> {
  const artifact = options.artifact ?? ARTIFACT;
  await mkdir(stageDir, { recursive: true });
  const artifactFile = `artifact-${manifest.version}-${manifest.artifact.sha256.slice(0, 12)}.bin`;
  const artifactPath = join(stageDir, artifactFile);
  await writeFile(artifactPath, artifact);
  const marker: StagedUpdateMarker = {
    schemaVersion: 1,
    product: "netplus",
    status: "staged",
    apply: "deferred",
    version: manifest.version,
    channel: manifest.channel,
    platform: manifest.platform,
    arch: manifest.arch,
    keyId: manifest.keyId,
    signature: manifest.signature,
    artifactFile,
    artifact: { ...manifest.artifact },
    manifest,
    currentVersion: options.installedVersion ?? "0.1.0",
    stagedAt: new Date(NOW).toISOString(),
    ...options.marker,
  };
  const markerPath = join(
    stageDir,
    `staged-${marker.version}-${marker.platform}-${marker.arch}-${marker.channel}.json`,
  );
  await writeFile(markerPath, `${JSON.stringify(marker, null, 2)}\n`);
  return { marker, markerPath, artifactPath };
}

function load(
  stageDir: string,
  options: { installedVersion?: string; now?: number; keyRing?: UpdateKeyRing } = {},
): Promise<VerifiedStagedUpdate> {
  return loadVerifiedStagedUpdate(
    {
      stageDir,
      keyRing: options.keyRing ?? KEY_RING,
      platform: "win32",
      arch: "x64",
      channel: "stable",
    },
    { installedVersion: options.installedVersion ?? "0.1.0", now: options.now ?? NOW },
  );
}

async function quarantineContents(stageDir: string): Promise<string> {
  const root = join(stageDir, "quarantine");
  const entries = await readdir(root);
  expect(entries).toHaveLength(1);
  return join(root, entries[0]!);
}

function readState(stateDir: string): Promise<ApplyState> {
  return readFile(join(stateDir, "apply-state.json"), "utf8").then((text) => JSON.parse(text) as ApplyState);
}

function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""], { stdio: "ignore" });
  if (!child.pid) throw new Error("could not spawn a dead-pid probe");
  return child.pid;
}

interface HarnessOptions {
  install?: (artifactPath: string) => number | Promise<number>;
  uninstall?: (artifactPath: string) => number | Promise<number>;
  stopError?: Error;
  stopErrorAt?: number;
  onStop?: () => void | Promise<void>;
  startError?: Error;
  previousMsi?: boolean;
}

async function harness(options: HarnessOptions = {}) {
  const dir = await workdir();
  const stageDir = join(dir, "stage");
  const stateDir = join(dir, "state");
  const previousMsiPath = join(dir, "previous-0.1.0.msi");
  if (options.previousMsi !== false) await writeFile(previousMsiPath, PREVIOUS_MSI);

  await writeStaged(stageDir, signed());
  const update = await load(stageDir);

  const calls: string[] = [];
  let stopCount = 0;
  const installer: InstallerRunner = {
    async install(artifactPath) {
      calls.push(`install:${basename(artifactPath)}`);
      return options.install ? await options.install(artifactPath) : 0;
    },
    async uninstall(artifactPath) {
      calls.push(`uninstall:${basename(artifactPath)}`);
      return options.uninstall ? await options.uninstall(artifactPath) : 0;
    },
  };
  const service: ServiceController = {
    async status() {
      return "running";
    },
    async stop(name) {
      calls.push(`stop:${name}`);
      stopCount++;
      if (options.onStop) await options.onStop();
      if (stopCount === (options.stopErrorAt ?? stopCount) && options.stopError) throw options.stopError;
    },
    async start(name) {
      calls.push(`start:${name}`);
      if (options.startError) throw options.startError;
    },
  };
  const executor = new UpdateExecutor({
    stateDir,
    previousMsiPath,
    serviceName: SERVICE,
    installer,
    service,
    now: () => NOW,
  });
  return { dir, stageDir, stateDir, previousMsiPath, update, calls, executor };
}

describe("loadVerifiedStagedUpdate", () => {
  it("selects the highest staged version for the target and re-verifies it", async () => {
    const dir = await workdir();
    await writeStaged(dir, signed({ version: "0.1.1" }));
    const newest = await writeStaged(dir, signed({ version: "0.1.2" }));

    const loaded = await load(dir);

    expect(loaded.manifest.version).toBe("0.1.2");
    expect(loaded.markerPath).toBe(newest.markerPath);
    expect(loaded.artifactPath).toBe(newest.artifactPath);
    expect(loaded.stagedFromVersion).toBe("0.1.0");
    expect(loaded.artifact.sha256).toBe(sha256(ARTIFACT));
    expect(await readFile(loaded.artifactPath)).toEqual(ARTIFACT);
  });

  it("rejects an artifact tampered after staging, moves it out and records the reason", async () => {
    const dir = await workdir();
    const staged = await writeStaged(dir, signed());
    const bytes = Buffer.from(await readFile(staged.artifactPath));
    bytes[0] = bytes[0]! ^ 0x01;
    await writeFile(staged.artifactPath, bytes);

    await expect(load(dir)).rejects.toMatchObject({ code: "artifact_hash_mismatch" });

    const quarantined = await quarantineContents(dir);
    const names = await readdir(quarantined);
    expect(names).toContain(basename(staged.artifactPath));
    expect(names).toContain(basename(staged.markerPath));
    expect(await readFile(join(quarantined, "reason.txt"), "utf8")).toContain("artifact_hash_mismatch");
    expect((await readdir(dir)).filter((name) => name.startsWith("staged-"))).toEqual([]);
    expect((await readdir(dir)).filter((name) => name.startsWith("artifact-"))).toEqual([]);
  });

  it("rejects an expired manifest", async () => {
    const dir = await workdir();
    await writeStaged(
      dir,
      signed({
        publishedAt: new Date(NOW - 120_000).toISOString(),
        expiresAt: new Date(NOW - 60_000).toISOString(),
      }),
    );
    await expect(load(dir)).rejects.toMatchObject({ code: "expired" });
    expect(await readFile(join(await quarantineContents(dir), "reason.txt"), "utf8")).toContain("expired");
  });

  it("rejects a revoked signing key", async () => {
    const dir = await workdir();
    await writeStaged(dir, signed());
    await expect(load(dir, { keyRing: { keys: KEY_RING.keys, revoked: [KEY_ID] } })).rejects.toMatchObject({
      code: "revoked_key",
    });
  });

  it("rejects a marker whose version does not match the signed manifest", async () => {
    const dir = await workdir();
    await writeStaged(dir, signed(), { marker: { version: "0.1.9" } });
    await expect(load(dir)).rejects.toMatchObject({ code: "marker_version_mismatch" });
  });

  it("rejects a staged marker for a different installed version", async () => {
    const dir = await workdir();
    await writeStaged(dir, signed(), { installedVersion: "0.1.0" });
    await expect(load(dir, { installedVersion: "0.1.1" })).rejects.toMatchObject({
      code: "installed_version_mismatch",
    });
  });

  it("rejects a rollback target below the manifest floor", async () => {
    const dir = await workdir();
    await writeStaged(dir, signed({ version: "0.1.2", rollbackFloor: "0.1.1" }), { installedVersion: "0.1.0" });
    await expect(load(dir)).rejects.toMatchObject({ code: "rollback_target_below_floor" });
  });

  it("rejects a missing artifact file", async () => {
    const dir = await workdir();
    const staged = await writeStaged(dir, signed());
    await rm(staged.artifactPath);
    await expect(load(dir)).rejects.toMatchObject({ code: "artifact_missing" });
    expect(await readdir(await quarantineContents(dir))).toContain(basename(staged.markerPath));
  });

  it("rejects a foreign artifact name without touching files outside the stage directory", async () => {
    const dir = await workdir();
    const staged = await writeStaged(dir, signed());
    const outside = join(dir, "..", `escape-${basename(dir)}.bin`);
    await writeFile(outside, ARTIFACT);
    const marker = { ...staged.marker, artifactFile: `../${basename(outside)}` };
    await writeFile(staged.markerPath, `${JSON.stringify(marker, null, 2)}\n`);

    await expect(load(dir)).rejects.toMatchObject({ code: "artifact_invalid_name" });
    expect(await readFile(outside)).toEqual(ARTIFACT);
    await rm(outside);
  });

  it("reports no_staged_update when nothing is staged", async () => {
    const dir = await workdir();
    await expect(load(dir)).rejects.toBeInstanceOf(UpdateApplyError);
    await expect(load(dir)).rejects.toMatchObject({ code: "no_staged_update" });
  });
});

describe("UpdateExecutor.apply", () => {
  it("stops the service, installs and restarts it, then records applied", async () => {
    const h = await harness();

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: true, phase: "applied", version: "0.1.1" });
    expect(h.calls).toEqual([
      `stop:${SERVICE}`,
      `install:${basename(h.update.artifactPath)}`,
      `start:${SERVICE}`,
    ]);
    const state = await readState(h.stateDir);
    expect(state).toMatchObject({
      phase: "applied",
      version: "0.1.1",
      previousVersion: "0.1.0",
      artifactSha256: sha256(ARTIFACT),
      previousMsiSha256: sha256(PREVIOUS_MSI),
    });
    const names = await readdir(h.stateDir);
    expect(names.filter((name) => name === "apply.lock" || name.endsWith(".tmp"))).toEqual([]);
    await expect(stat(h.update.markerPath)).rejects.toMatchObject({ code: "ENOENT" });
    if (!result.ok) throw new Error("expected success");
    expect(result.retainedPreviousPath).toBeTruthy();
    expect(await readFile(result.retainedPreviousPath!)).toEqual(ARTIFACT);
  });

  it("re-hashes the installer immediately before running it after stopping the service", async () => {
    let artifactPath = "";
    const h = await harness({
      onStop: async () => {
        const bytes = Buffer.from(await readFile(artifactPath));
        bytes[0] = bytes[0]! ^ 0x01;
        await writeFile(artifactPath, bytes);
      },
    });
    artifactPath = h.update.artifactPath;

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "artifact_hash_mismatch", phase: "failed" });
    expect(h.calls).toEqual([`stop:${SERVICE}`, `start:${SERVICE}`]);
    expect((await readState(h.stateDir)).phase).toBe("failed");
  });

  it("uses the retained package as the previous installer for a second apply", async () => {
    const h = await harness();
    const first = await h.executor.apply(h.update);
    if (!first.ok || !first.retainedPreviousPath) throw new Error("expected a retained package");
    expect(basename(first.retainedPreviousPath).startsWith("previous-0.1.1")).toBe(true);
    h.calls.length = 0;

    await writeStaged(h.stageDir, signed({ version: "0.1.2" }), { installedVersion: "0.1.1" });
    const second = await load(h.stageDir, { installedVersion: "0.1.1" });
    const result = await h.executor.apply(second);

    expect(result).toMatchObject({ ok: true, phase: "applied", version: "0.1.2" });
    expect(h.calls).toEqual([
      `stop:${SERVICE}`,
      `install:${basename(second.artifactPath)}`,
      `start:${SERVICE}`,
    ]);
    const state = await readState(h.stateDir);
    expect(state).toMatchObject({
      version: "0.1.2",
      previousVersion: "0.1.1",
      previousMsiPath: first.retainedPreviousPath,
      artifactSha256: sha256(ARTIFACT),
    });
  });

  it("rejects a tampered previous package before a second apply", async () => {
    const h = await harness();
    const first = await h.executor.apply(h.update);
    if (!first.ok || !first.retainedPreviousPath) throw new Error("expected a retained package");
    const bytes = Buffer.from(await readFile(first.retainedPreviousPath));
    bytes[0] = bytes[0]! ^ 0x01;
    await writeFile(first.retainedPreviousPath, bytes);
    await writeStaged(h.stageDir, signed({ version: "0.1.2" }), { installedVersion: "0.1.1" });
    const second = await load(h.stageDir, { installedVersion: "0.1.1" });
    h.calls.length = 0;

    const result = await h.executor.apply(second);

    expect(result).toMatchObject({ ok: false, code: "previous_hash_mismatch" });
    expect(h.calls).toEqual([]);
  });

  it("refuses to run an installer whose bytes changed after loading", async () => {
    const h = await harness();
    const bytes = Buffer.from(await readFile(h.update.artifactPath));
    bytes[0] = bytes[0]! ^ 0x01;
    await writeFile(h.update.artifactPath, bytes);

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "artifact_hash_mismatch" });
    expect(h.calls).toEqual([]);
  });

  it("fails closed when the previous MSI is missing", async () => {
    const h = await harness({ previousMsi: false });

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "rollback_unavailable" });
    expect(h.calls).toEqual([]);
  });

  it("refuses to install before stopping the service", async () => {
    const h = await harness({ stopError: new Error("service is not stoppable") });

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "stop_failed" });
    expect(h.calls).toEqual([`stop:${SERVICE}`]);
    expect((await readState(h.stateDir)).phase).toBe("failed");
  });

  it("uninstalls the new MSI and reinstalls the previous one when the installer fails", async () => {
    const h = await harness({
      install: (artifactPath) => (basename(artifactPath).startsWith("previous-") ? 0 : 1),
    });

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "install_failed", rolledBack: true, phase: "rolled_back" });
    expect(h.calls).toEqual([
      `stop:${SERVICE}`,
      `install:${basename(h.update.artifactPath)}`,
      `stop:${SERVICE}`,
      `uninstall:${basename(h.update.artifactPath)}`,
      `install:${basename(h.previousMsiPath)}`,
      `start:${SERVICE}`,
    ]);
    expect((await readState(h.stateDir)).phase).toBe("rolled_back");
  });

  it("rolls back when the installer runner throws", async () => {
    const h = await harness({
      install: (artifactPath) => {
        if (!basename(artifactPath).startsWith("previous-")) throw new Error("msiexec could not start");
        return 0;
      },
    });

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "install_failed", rolledBack: true });
    expect(h.calls).toContain(`install:${basename(h.previousMsiPath)}`);
    expect((await readState(h.stateDir)).phase).toBe("rolled_back");
  });

  it("reports rollback_failed when the previous MSI cannot be installed", async () => {
    const h = await harness({ install: () => 1 });

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "rollback_failed", rolledBack: false });
    expect((await readState(h.stateDir)).phase).toBe("failed");
  });

  it.each([3010, 1641])("treats installer exit %i as reboot_required", async (exitCode) => {
    const h = await harness({ install: () => exitCode });

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: true, phase: "reboot_required", rebootRequired: true });
    expect(h.calls).toContain(`start:${SERVICE}`);
    const state = await readState(h.stateDir);
    expect(state.phase).toBe("reboot_required");
  });

  it("refuses while a live apply lock is held", async () => {
    const h = await harness();
    await mkdir(h.stateDir, { recursive: true });
    await writeFile(
      join(h.stateDir, "apply.lock"),
      JSON.stringify({ pid: process.pid, startedAt: new Date(NOW).toISOString(), token: "active" }),
    );

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "lock_busy" });
    expect(h.calls).toEqual([]);
  });

  it("never reclaims an old lock while its recorded process is alive", async () => {
    const h = await harness();
    await mkdir(h.stateDir, { recursive: true });
    const lockPath = join(h.stateDir, "apply.lock");
    await writeFile(
      lockPath,
      JSON.stringify({ pid: process.pid, startedAt: new Date(NOW - 700_000).toISOString(), token: "live" }),
    );
    const old = new Date(NOW - 700_000);
    await utimes(lockPath, old, old);

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "lock_busy" });
    expect(h.calls).toEqual([]);
  });

  it("reclaims a stale lock whose recorded process is gone", async () => {
    const h = await harness();
    await mkdir(h.stateDir, { recursive: true });
    const lockPath = join(h.stateDir, "apply.lock");
    await writeFile(
      lockPath,
      JSON.stringify({ pid: deadPid(), startedAt: new Date(NOW - 700_000).toISOString(), token: "stale" }),
    );
    const old = new Date(NOW - 700_000);
    await utimes(lockPath, old, old);

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: true, phase: "applied" });
    expect((await readdir(h.stateDir)).filter((name) => name === "apply.lock")).toEqual([]);
  });

  it("fails closed on a fresh unreadable lock", async () => {
    const h = await harness();
    await mkdir(h.stateDir, { recursive: true });
    await writeFile(join(h.stateDir, "apply.lock"), "not json");

    const result = await h.executor.apply(h.update);

    expect(result).toMatchObject({ ok: false, code: "lock_corrupt" });
    expect(h.calls).toEqual([]);
  });
});

describe("UpdateExecutor.recover", () => {
  it.each(["prepared", "installing", "rolling_back"] as const)(
    "marks a crashed %s phase failed without running an installer",
    async (phase) => {
      const h = await harness();
      await mkdir(h.stateDir, { recursive: true });
      await writeFile(
        join(h.stateDir, "apply-state.json"),
        JSON.stringify({
          schemaVersion: 1,
          phase,
          version: "0.1.1",
          previousVersion: "0.1.0",
          artifactPath: h.update.artifactPath,
          markerPath: h.update.markerPath,
          previousMsiPath: h.previousMsiPath,
          serviceName: SERVICE,
          artifactSha256: sha256(ARTIFACT),
          previousMsiSha256: sha256(PREVIOUS_MSI),
          updatedAt: new Date(NOW).toISOString(),
        }),
      );

      const recovered = await h.executor.recover();

      expect(recovered).toMatchObject({ phase: "failed", previousPhase: phase, recoveredFromCrash: true });
      expect(h.calls).toEqual([]);
      expect((await readState(h.stateDir)).phase).toBe("failed");
    },
  );

  it("returns none when no state exists", async () => {
    const h = await harness();
    await expect(h.executor.recover()).resolves.toMatchObject({ phase: "none", recoveredFromCrash: false });
  });
});

describe("UpdateExecutor.rollback", () => {
  it("stops the service, uninstalls the applied MSI, reinstalls the previous one and restarts it", async () => {
    const h = await harness();
    const applied = await h.executor.apply(h.update);
    expect(applied.ok).toBe(true);
    h.calls.length = 0;

    const result = await h.executor.rollback();

    expect(result).toMatchObject({ ok: true, phase: "rolled_back" });
    expect(h.calls).toEqual([
      `stop:${SERVICE}`,
      `uninstall:${basename(h.update.artifactPath)}`,
      `install:${basename(h.previousMsiPath)}`,
      `start:${SERVICE}`,
    ]);
    expect((await readState(h.stateDir)).phase).toBe("rolled_back");
  });

  it("does not re-load a consumed staged update after apply and still rolls back", async () => {
    const h = await harness();
    const applied = await h.executor.apply(h.update);
    expect(applied.ok).toBe(true);
    await expect(load(h.stageDir, { installedVersion: "0.1.1" })).rejects.toMatchObject({
      code: "no_staged_update",
    });

    const result = await h.executor.rollback();

    expect(result).toMatchObject({ ok: true, phase: "rolled_back" });
  });

  it("rejects a tampered applied package before rollback", async () => {
    const h = await harness();
    const applied = await h.executor.apply(h.update);
    expect(applied.ok).toBe(true);
    const bytes = Buffer.from(await readFile(h.update.artifactPath));
    bytes[0] = bytes[0]! ^ 0x01;
    await writeFile(h.update.artifactPath, bytes);
    h.calls.length = 0;

    const result = await h.executor.rollback();

    expect(result).toMatchObject({ ok: false, code: "artifact_hash_mismatch" });
    expect(h.calls).toEqual([]);
  });

  it("rejects a tampered previous MSI before rollback", async () => {
    const h = await harness();
    const applied = await h.executor.apply(h.update);
    expect(applied.ok).toBe(true);
    const bytes = Buffer.from(await readFile(h.previousMsiPath));
    bytes[0] = bytes[0]! ^ 0x01;
    await writeFile(h.previousMsiPath, bytes);
    h.calls.length = 0;

    const result = await h.executor.rollback();

    expect(result).toMatchObject({ ok: false, code: "previous_hash_mismatch" });
    expect(h.calls).toEqual([]);
  });

  it("fails closed when the previous MSI disappeared", async () => {
    const h = await harness();
    await h.executor.apply(h.update);
    await rm(h.previousMsiPath);
    h.calls.length = 0;

    const result = await h.executor.rollback();

    expect(result).toMatchObject({ ok: false, code: "rollback_unavailable" });
    expect(h.calls).toEqual([]);
  });

  it("rolls back from a failed state", async () => {
    const h = await harness({ stopError: new Error("service is not stoppable"), stopErrorAt: 1 });
    h.calls.length = 0;
    const failed = await h.executor.apply(h.update);
    expect(failed).toMatchObject({ ok: false, code: "stop_failed" });
    h.calls.length = 0;

    const result = await h.executor.rollback();

    expect(result).toMatchObject({ ok: true, phase: "rolled_back" });
    expect(h.calls).toEqual([
      `stop:${SERVICE}`,
      `uninstall:${basename(h.update.artifactPath)}`,
      `install:${basename(h.previousMsiPath)}`,
      `start:${SERVICE}`,
    ]);
  });

  it("accepts a reboot exit code from the rollback uninstall", async () => {
    const h = await harness({ uninstall: () => 3010 });
    const applied = await h.executor.apply(h.update);
    expect(applied.ok).toBe(true);
    h.calls.length = 0;

    const result = await h.executor.rollback();

    expect(result).toMatchObject({ ok: true, phase: "rolled_back", rebootRequired: true });
    expect(h.calls).toEqual([
      `stop:${SERVICE}`,
      `uninstall:${basename(h.update.artifactPath)}`,
      `install:${basename(h.previousMsiPath)}`,
      `start:${SERVICE}`,
    ]);
  });

  it("restarts the service and does not run an installer when rollback cannot stop it", async () => {
    const h = await harness({ stopError: new Error("service is not stoppable"), stopErrorAt: 2 });
    const applied = await h.executor.apply(h.update);
    expect(applied.ok).toBe(true);
    h.calls.length = 0;

    const result = await h.executor.rollback();

    expect(result).toMatchObject({ ok: false, code: "stop_failed" });
    expect(h.calls).toEqual([`stop:${SERVICE}`, `start:${SERVICE}`]);
  });
});
