/**
 * Host-agent signed-update apply/rollback core (T3.2 / P-016).
 *
 * This module is a tested, dependency-free orchestration core with injected
 * installer and service ports. It does not ship or run a real Windows MSI
 * helper; the parent process supplies `InstallerRunner` and `ServiceController`.
 * It never trusts staged marker metadata: the signed manifest is re-verified
 * and the artifact is re-hashed before any installer is allowed to run.
 *
 * State lives in `stateDir`: `apply.lock` (exclusive, stale-detectable) and
 * `apply-state.json` (written temp+fsync+rename). State and lock records hold
 * versions, paths and phases only, never secrets.
 */
import { randomBytes } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import { basename, extname, join } from "node:path";
import {
  compareSemver,
  parseSemver,
  verifyUpdateManifest,
  type UpdateArch,
  type UpdateChannel,
  type UpdateKeyRing,
  type UpdateManifest,
  type UpdatePlatform,
  type UpdateVerifyFailureCode,
} from "../../../packages/shared/src/update-manifest.js";
import { hashFile, readStagedMarkers, safeArtifactFile, safeVersion, type StagedUpdateMarker } from "./updater.js";

const STATE_FILE = "apply-state.json";
const LOCK_FILE = "apply.lock";
const DEFAULT_STALE_LOCK_MS = 10 * 60_000;
const MSI_SUCCESS = 0;
const MSI_REBOOT_REQUIRED = 3010;
const MSI_REBOOT_INITIATED = 1641;
const MSI_UNKNOWN_PRODUCT = 1605;

export type UpdateApplyErrorCode =
  | UpdateVerifyFailureCode
  | "no_staged_update"
  | "marker_version_mismatch"
  | "installed_version_mismatch"
  | "artifact_invalid_name"
  | "artifact_missing"
  | "rollback_target_below_floor"
  | "rollback_unavailable"
  | "previous_hash_mismatch"
  | "lock_busy"
  | "lock_corrupt"
  | "stop_failed"
  | "start_failed"
  | "install_failed"
  | "rollback_failed"
  | "no_applied_update"
  | "state_invalid"
  | "io_error";

export class UpdateApplyError extends Error {
  constructor(
    public readonly code: UpdateApplyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "UpdateApplyError";
  }
}

export interface VerifiedStagedUpdate {
  marker: StagedUpdateMarker;
  markerPath: string;
  artifactPath: string;
  manifest: UpdateManifest;
  artifact: UpdateManifest["artifact"];
  /** The installed version the update was staged from; becomes the rollback target. */
  stagedFromVersion: string;
}

export interface LoadStagedUpdateOptions {
  stageDir: string;
  keyRing: UpdateKeyRing;
  platform: UpdatePlatform;
  arch: UpdateArch;
  channel: UpdateChannel;
}

export interface LoadStagedUpdateExpectations {
  installedVersion: string;
  now?: number;
}

/**
 * Best effort: move a rejected staged artifact and marker aside with the
 * failure reason so an operator can inspect them. Rejection itself happens
 * regardless of whether the move succeeds.
 */
async function quarantine(
  stageDir: string,
  markerPath: string,
  artifactPath: string | undefined,
  code: string,
  message: string,
): Promise<void> {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const target = join(stageDir, "quarantine", `${stamp}-${randomBytes(4).toString("hex")}`);
    await mkdir(target, { recursive: true, mode: 0o700 });
    if (artifactPath) await rename(artifactPath, join(target, basename(artifactPath))).catch(() => undefined);
    await rename(markerPath, join(target, basename(markerPath))).catch(() => undefined);
    await writeFile(join(target, "reason.txt"), `${code}: ${message}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Quarantine is diagnostic only.
  }
}

/**
 * Select the highest staged marker for the target, then re-verify everything
 * the marker claims. Marker metadata is never trusted: the signed manifest is
 * verified again, its version must match the marker, the marker must have been
 * staged for the version that is actually installed, and the artifact bytes
 * must still match the signed size and SHA-256.
 */
export async function loadVerifiedStagedUpdate(
  options: LoadStagedUpdateOptions,
  expectations: LoadStagedUpdateExpectations,
): Promise<VerifiedStagedUpdate> {
  const markers = await readStagedMarkers(options.stageDir);
  const candidates = markers.filter(({ marker }) => {
    if (marker.channel !== options.channel || marker.platform !== options.platform || marker.arch !== options.arch) {
      return false;
    }
    return parseSemver(marker.version) !== null;
  });
  candidates.sort((left, right) => compareSemver(right.marker.version, left.marker.version));
  const selected = candidates[0];
  if (!selected) {
    throw new UpdateApplyError("no_staged_update", "No staged update matches the target platform, architecture and channel");
  }

  const { marker, markerPath } = selected;
  let artifactPath: string | undefined;
  try {
    const verification = verifyUpdateManifest(marker.manifest, {
      keyRing: options.keyRing,
      now: expectations.now,
      expected: {
        channel: options.channel,
        platform: options.platform,
        arch: options.arch,
        installedVersion: expectations.installedVersion,
      },
    });
    if (!verification.ok) throw new UpdateApplyError(verification.code, verification.message);
    const manifest = verification.manifest;

    if (marker.version !== manifest.version) {
      throw new UpdateApplyError(
        "marker_version_mismatch",
        `Staged marker says ${marker.version} but the signed manifest says ${manifest.version}`,
      );
    }
    if (marker.currentVersion !== expectations.installedVersion) {
      throw new UpdateApplyError(
        "installed_version_mismatch",
        `Update was staged from ${marker.currentVersion} but ${expectations.installedVersion} is installed`,
      );
    }
    // The installed version is the rollback target. Refuse an update whose
    // manifest forbids rolling back to it.
    if (compareSemver(expectations.installedVersion, manifest.rollbackFloor) < 0) {
      throw new UpdateApplyError(
        "rollback_target_below_floor",
        `Installed ${expectations.installedVersion} is below the rollback floor ${manifest.rollbackFloor}`,
      );
    }
    if (!safeArtifactFile(marker.artifactFile)) {
      throw new UpdateApplyError("artifact_invalid_name", `Staged artifact name is not allowed: ${marker.artifactFile}`);
    }

    artifactPath = join(options.stageDir, marker.artifactFile);
    let info;
    try {
      info = await stat(artifactPath);
    } catch {
      throw new UpdateApplyError("artifact_missing", `Staged artifact is missing: ${marker.artifactFile}`);
    }
    if (!info.isFile()) {
      throw new UpdateApplyError("artifact_missing", `Staged artifact is not a regular file: ${marker.artifactFile}`);
    }
    if (info.size !== manifest.artifact.size) {
      throw new UpdateApplyError(
        "artifact_size_mismatch",
        `Staged artifact is ${info.size} bytes but the signed manifest requires ${manifest.artifact.size}`,
      );
    }
    const digest = await hashFile(artifactPath);
    if (digest.size !== manifest.artifact.size) {
      throw new UpdateApplyError(
        "artifact_size_mismatch",
        `Staged artifact is ${digest.size} bytes but the signed manifest requires ${manifest.artifact.size}`,
      );
    }
    if (digest.sha256 !== manifest.artifact.sha256) {
      throw new UpdateApplyError("artifact_hash_mismatch", "Staged artifact SHA-256 does not match the signed manifest");
    }

    return {
      marker,
      markerPath,
      artifactPath,
      manifest,
      artifact: { ...manifest.artifact },
      stagedFromVersion: marker.currentVersion,
    };
  } catch (error) {
    const failure =
      error instanceof UpdateApplyError ? error : new UpdateApplyError("io_error", (error as Error).message);
    await quarantine(options.stageDir, markerPath, artifactPath, failure.code, failure.message);
    throw failure;
  }
}

export type ApplyPhase =
  | "prepared"
  | "installing"
  | "applied"
  | "reboot_required"
  | "rolling_back"
  | "rolled_back"
  | "failed";

const APPLY_PHASES: readonly ApplyPhase[] = [
  "prepared",
  "installing",
  "applied",
  "reboot_required",
  "rolling_back",
  "rolled_back",
  "failed",
];

export interface ApplyState {
  schemaVersion: 1;
  phase: ApplyPhase;
  version: string;
  previousVersion: string;
  artifactPath: string;
  markerPath: string;
  previousMsiPath: string;
  serviceName: string;
  /** SHA-256 of the package this state installed. */
  artifactSha256: string;
  /** SHA-256 of the package that must be installed to roll back. */
  previousMsiSha256: string;
  updatedAt: string;
  detail?: string;
  rebootRequired?: boolean;
}

interface ApplyStateBase {
  version: string;
  previousVersion: string;
  artifactPath: string;
  markerPath: string;
  previousMsiPath: string;
  serviceName: string;
  artifactSha256: string;
  previousMsiSha256: string;
}

export interface UpdateApplySuccess {
  ok: true;
  phase: "applied" | "reboot_required" | "rolled_back";
  version: string;
  artifactPath: string;
  previousMsiPath?: string;
  /** Where the applied package was copied for the next update's rollback. */
  retainedPreviousPath?: string;
  rebootRequired?: boolean;
}

export interface UpdateApplyFailure {
  ok: false;
  code: UpdateApplyErrorCode;
  message: string;
  phase?: ApplyPhase;
  rolledBack?: boolean;
  rebootRequired?: boolean;
}

export type UpdateApplyResult = UpdateApplySuccess | UpdateApplyFailure;

export interface UpdateRecovery {
  phase: ApplyPhase | "none";
  /** The crash phase that was marked failed, when recovery intervened. */
  previousPhase?: ApplyPhase;
  recoveredFromCrash: boolean;
  state?: ApplyState;
}

export interface InstallerRunner {
  install(artifactPath: string, logPath: string): Promise<number>;
  uninstall(artifactPath: string, logPath: string): Promise<number>;
}

export interface ServiceController {
  status(name: string): Promise<string>;
  stop(name: string): Promise<void>;
  start(name: string): Promise<void>;
}

export interface UpdateExecutorOptions {
  stateDir: string;
  installer: InstallerRunner;
  service: ServiceController;
  /** Operator-supplied installer for the currently installed version. */
  previousMsiPath?: string;
  serviceName?: string;
  now?: () => number;
  staleLockMs?: number;
  /** Copy the applied package into stateDir as the next rollback candidate. */
  retainPrevious?: boolean;
}

function failure(
  code: UpdateApplyErrorCode,
  message: string,
  extra: Omit<UpdateApplyFailure, "ok" | "code" | "message"> = {},
): UpdateApplyFailure {
  return { ok: false, code, message, ...extra };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRebootExit(code: number): boolean {
  return code === MSI_REBOOT_REQUIRED || code === MSI_REBOOT_INITIATED;
}

async function usableFile(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

function isApplyState(value: unknown): value is ApplyState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<ApplyState>;
  return (
    state.schemaVersion === 1 &&
    typeof state.phase === "string" &&
    (APPLY_PHASES as readonly string[]).includes(state.phase) &&
    typeof state.version === "string" &&
    typeof state.previousVersion === "string" &&
    typeof state.artifactPath === "string" &&
    typeof state.markerPath === "string" &&
    typeof state.previousMsiPath === "string" &&
    typeof state.serviceName === "string" &&
    typeof state.artifactSha256 === "string" &&
    /^[a-f0-9]{64}$/.test(state.artifactSha256) &&
    typeof state.previousMsiSha256 === "string" &&
    /^[a-f0-9]{64}$/.test(state.previousMsiSha256) &&
    typeof state.updatedAt === "string"
  );
}

function stateBase(state: ApplyState): ApplyStateBase {
  return {
    version: state.version,
    previousVersion: state.previousVersion,
    artifactPath: state.artifactPath,
    markerPath: state.markerPath,
    previousMsiPath: state.previousMsiPath,
    serviceName: state.serviceName,
    artifactSha256: state.artifactSha256,
    previousMsiSha256: state.previousMsiSha256,
  };
}

function pidAlive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function fileMatchesSha256(path: string, expected: string): Promise<boolean> {
  const digest = await hashFile(path).catch(() => null);
  return digest?.sha256 === expected;
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const temp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  let handle: FileHandle | undefined;
  try {
    handle = await open(temp, "wx", 0o600);
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temp, path);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

interface LockRecord {
  pid: number;
  startedAt: string;
  token: string;
}

interface LockHandle {
  release(): Promise<void>;
}

export class UpdateExecutor {
  private readonly stateDir: string;
  private readonly installer: InstallerRunner;
  private readonly service: ServiceController;
  private previousMsiPath: string | undefined;
  private readonly serviceName: string;
  private readonly now: () => number;
  private readonly staleLockMs: number;
  private readonly retainPrevious: boolean;

  constructor(options: UpdateExecutorOptions) {
    this.stateDir = options.stateDir;
    this.installer = options.installer;
    this.service = options.service;
    this.previousMsiPath = options.previousMsiPath;
    this.serviceName = options.serviceName ?? "NetPlusHostAgent";
    this.now = options.now ?? Date.now;
    this.staleLockMs = options.staleLockMs ?? DEFAULT_STALE_LOCK_MS;
    this.retainPrevious = options.retainPrevious ?? true;
  }

  private statePath(): string {
    return join(this.stateDir, STATE_FILE);
  }

  private lockPath(): string {
    return join(this.stateDir, LOCK_FILE);
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString();
  }

  private async writeState(
    base: ApplyStateBase,
    phase: ApplyPhase,
    extra: { detail?: string; rebootRequired?: boolean } = {},
  ): Promise<ApplyState> {
    const state: ApplyState = { schemaVersion: 1, ...base, ...extra, phase, updatedAt: this.timestamp() };
    await writeJsonAtomic(this.statePath(), state);
    return state;
  }

  private async readState(): Promise<ApplyState | null> {
    let raw: string;
    try {
      raw = await readFile(this.statePath(), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new UpdateApplyError("io_error", `Cannot read the update state: ${message(error)}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new UpdateApplyError("state_invalid", "The update state file is not valid JSON");
    }
    if (!isApplyState(parsed)) throw new UpdateApplyError("state_invalid", "The update state file has an unexpected shape");
    return parsed;
  }

  private async acquireLock(): Promise<LockHandle> {
    const path = this.lockPath();
    const record: LockRecord = {
      pid: process.pid,
      startedAt: this.timestamp(),
      token: randomBytes(8).toString("hex"),
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await writeFile(path, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
        return {
          release: async () => {
            try {
              const current = JSON.parse(await readFile(path, "utf8")) as Partial<LockRecord>;
              if (current.token === record.token) await rm(path, { force: true });
            } catch {
              // The lock is already gone or was replaced; never delete a lock we do not own.
            }
          },
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw new UpdateApplyError("io_error", `Cannot create the update lock: ${message(error)}`);
        }
      }

      let existing: Partial<LockRecord> | null = null;
      try {
        existing = JSON.parse(await readFile(path, "utf8")) as Partial<LockRecord>;
      } catch {
        existing = null;
      }
      if (existing && typeof existing.pid === "number" && Number.isInteger(existing.pid) && existing.pid > 0) {
        // Never reclaim a lock while its recorded process is alive, no matter its age.
        if (pidAlive(existing.pid)) {
          throw new UpdateApplyError("lock_busy", "Another update apply is in progress");
        }
        await rm(path, { force: true }).catch(() => undefined);
        continue;
      }

      // The lock is unreadable and has no trustworthy owner: reclaim only when old.
      let stale = false;
      try {
        const info = await stat(path);
        stale = this.now() - info.mtimeMs > this.staleLockMs;
      } catch {
        continue; // The lock vanished between create and stat; retry.
      }
      if (!stale) {
        throw new UpdateApplyError(
          "lock_corrupt",
          "The update lock is unreadable and not stale; refusing to guess",
        );
      }
      await rm(path, { force: true }).catch(() => undefined);
    }
    throw new UpdateApplyError("lock_busy", "Could not acquire the update lock");
  }

  private logPath(operation: string, version: string): string {
    return join(this.stateDir, `${operation}-${safeVersion(version)}.log`);
  }

  private async runInstallerSafely(
    operation: "install" | "uninstall",
    artifactPath: string,
    version: string,
  ): Promise<{ code: number; detail?: string }> {
    try {
      const log = this.logPath(operation, version);
      const code =
        operation === "install"
          ? await this.installer.install(artifactPath, log)
          : await this.installer.uninstall(artifactPath, log);
      return { code };
    } catch (error) {
      return { code: -1, detail: `${operation} runner failed: ${message(error)}` };
    }
  }

  /**
   * Copy the package we just installed so the next update can roll back to it.
   * The executor cannot change the next process's options: the caller must use
   * the returned path as `previousMsiPath` for the next apply.
   */
  private async retainAppliedPackage(update: VerifiedStagedUpdate): Promise<string | undefined> {
    if (!this.retainPrevious) return undefined;
    const extension = extname(update.artifactPath) || ".bin";
    const target = join(this.stateDir, `previous-${safeVersion(update.manifest.version)}${extension}`);
    try {
      await copyFile(update.artifactPath, target);
      await chmod(target, 0o600).catch(() => undefined);
      return target;
    } catch {
      return undefined;
    }
  }

  /**
   * Consume the staged marker after a successful apply. `readStagedMarkers`
   * only selects `staged-*.json`, so a fallback rename still makes the applied
   * package unselectable if deletion is denied.
   */
  private async consumeStagedMarker(update: VerifiedStagedUpdate): Promise<void> {
    try {
      await rm(update.markerPath, { force: true });
    } catch {
      await rename(update.markerPath, `${update.markerPath}.consumed`).catch(() => undefined);
    }
  }

  async apply(update: VerifiedStagedUpdate): Promise<UpdateApplyResult> {
    const previousMsiPath = this.previousMsiPath;
    if (!previousMsiPath) {
      return failure("rollback_unavailable", "No previous installer is configured; refusing to apply without a rollback path");
    }
    if (!(await usableFile(previousMsiPath))) {
      return failure("rollback_unavailable", `The previous installer is missing or empty: ${previousMsiPath}`);
    }
    const previousHash = await hashFile(previousMsiPath).catch(() => null);
    if (!previousHash) {
      return failure("rollback_unavailable", `The previous installer cannot be read: ${previousMsiPath}`);
    }
    try {
      if (compareSemver(update.stagedFromVersion, update.manifest.rollbackFloor) < 0) {
        return failure(
          "rollback_target_below_floor",
          `Installed ${update.stagedFromVersion} is below the rollback floor ${update.manifest.rollbackFloor}`,
        );
      }
    } catch {
      return failure("invalid_version", `Cannot compare ${update.stagedFromVersion} with the manifest rollback floor`);
    }

    let priorState: ApplyState | null;
    try {
      priorState = await this.readState();
    } catch (error) {
      return error instanceof UpdateApplyError
        ? failure(error.code, error.message)
        : failure("io_error", message(error));
    }
    // After the first apply, the operator-supplied previous package must be
    // exactly the package the last apply recorded as installed.
    if (
      priorState &&
      (priorState.phase === "applied" || priorState.phase === "reboot_required") &&
      previousHash.sha256 !== priorState.artifactSha256
    ) {
      return failure(
        "previous_hash_mismatch",
        `The previous installer does not match the package recorded as installed (${priorState.version})`,
      );
    }

    // Load-time verification can go stale; re-hash right before execution.
    let artifactStat;
    try {
      artifactStat = await stat(update.artifactPath);
    } catch {
      return failure("artifact_missing", `The staged installer is missing: ${update.artifactPath}`);
    }
    if (!artifactStat.isFile() || artifactStat.size === 0) {
      return failure("artifact_missing", `The staged installer is missing or empty: ${update.artifactPath}`);
    }
    if (artifactStat.size !== update.manifest.artifact.size) {
      return failure("artifact_size_mismatch", "The staged installer no longer matches the signed size");
    }
    const digest = await hashFile(update.artifactPath).catch(() => null);
    if (!digest || digest.sha256 !== update.manifest.artifact.sha256) {
      return failure("artifact_hash_mismatch", "The staged installer no longer matches the signed SHA-256");
    }

    try {
      await mkdir(this.stateDir, { recursive: true, mode: 0o700 });
    } catch (error) {
      return failure("io_error", `Cannot create the update state directory: ${message(error)}`);
    }
    await chmod(this.stateDir, 0o700).catch(() => undefined);

    const base: ApplyStateBase = {
      version: update.manifest.version,
      previousVersion: update.stagedFromVersion,
      artifactPath: update.artifactPath,
      markerPath: update.markerPath,
      previousMsiPath,
      serviceName: this.serviceName,
      artifactSha256: update.manifest.artifact.sha256,
      previousMsiSha256: previousHash.sha256,
    };

    let lock: LockHandle;
    try {
      lock = await this.acquireLock();
    } catch (error) {
      return error instanceof UpdateApplyError
        ? failure(error.code, error.message)
        : failure("io_error", message(error));
    }

    try {
      await this.writeState(base, "prepared");
      await this.writeState(base, "installing");

      try {
        await this.service.stop(this.serviceName);
      } catch (error) {
        const detail = `service stop failed: ${message(error)}`;
        await this.writeState(base, "failed", { detail });
        return failure("stop_failed", detail, { phase: "failed" });
      }

      // Re-hash immediately before execution; do not trust an earlier read.
      if (!(await fileMatchesSha256(update.artifactPath, base.artifactSha256))) {
        const detail = "The staged installer changed after verification; refusing to run it";
        await this.service.start(this.serviceName).catch(() => undefined);
        await this.writeState(base, "failed", { detail });
        return failure("artifact_hash_mismatch", detail, { phase: "failed" });
      }

      let exitCode: number;
      let installDetail: string | undefined;
      try {
        exitCode = await this.installer.install(update.artifactPath, this.logPath("install", update.manifest.version));
      } catch (error) {
        exitCode = -1;
        installDetail = `installer runner failed: ${message(error)}`;
      }

      if (exitCode === MSI_SUCCESS || isRebootExit(exitCode)) {
        const rebootRequired = isRebootExit(exitCode);
        await this.writeState(base, rebootRequired ? "reboot_required" : "applied", { rebootRequired });
        const retainedPreviousPath = await this.retainAppliedPackage(update);
        if (retainedPreviousPath) this.previousMsiPath = retainedPreviousPath;
        // Consume the staged marker: a retry must not re-select this package.
        await this.consumeStagedMarker(update);
        try {
          await this.service.start(this.serviceName);
        } catch (error) {
          const detail = `service start failed: ${message(error)}`;
          if (!rebootRequired) {
            await this.writeState(base, "applied", { detail });
            return failure("start_failed", detail, { phase: "applied" });
          }
          await this.writeState(base, "reboot_required", { detail, rebootRequired: true });
        }
        return {
          ok: true,
          phase: rebootRequired ? "reboot_required" : "applied",
          version: update.manifest.version,
          artifactPath: update.artifactPath,
          previousMsiPath,
          retainedPreviousPath,
          ...(rebootRequired ? { rebootRequired: true } : {}),
        };
      }

      return await this.rollbackFailedInstall(update, base, installDetail ?? `installer exited with ${exitCode}`);
    } catch (error) {
      const detail = message(error);
      await this.writeState(base, "failed", { detail }).catch(() => undefined);
      return error instanceof UpdateApplyError
        ? failure(error.code, error.message, { phase: "failed" })
        : failure("io_error", detail, { phase: "failed" });
    } finally {
      await lock.release();
    }
  }

  private async rollbackFailedInstall(
    update: VerifiedStagedUpdate,
    base: ApplyStateBase,
    installDetail: string,
  ): Promise<UpdateApplyResult> {
    try {
      await this.service.stop(this.serviceName);
    } catch (error) {
      const detail = `service stop failed before rollback: ${message(error)}`;
      await this.service.start(this.serviceName).catch(() => undefined);
      await this.writeState(base, "failed", { detail });
      return failure("stop_failed", detail, { phase: "failed", rolledBack: false });
    }

    const detailParts = [installDetail];
    let uninstallRebootRequired = false;
    if (await fileMatchesSha256(update.artifactPath, base.artifactSha256)) {
      const uninstall = await this.runInstallerSafely("uninstall", update.artifactPath, update.manifest.version);
      uninstallRebootRequired = isRebootExit(uninstall.code);
      if (uninstall.code !== MSI_SUCCESS && uninstall.code !== MSI_UNKNOWN_PRODUCT && !uninstallRebootRequired) {
        detailParts.push(`uninstall of ${update.manifest.version} exited with ${uninstall.code}`);
      }
      if (uninstall.detail) detailParts.push(uninstall.detail);
    } else {
      detailParts.push("applied package hash changed; skipped uninstall");
    }

    // Re-hash immediately before re-installing; never execute unverified bytes.
    if (!(await fileMatchesSha256(base.previousMsiPath, base.previousMsiSha256))) {
      detailParts.push("previous installer hash changed; refusing to install it");
      const detail = detailParts.join("; ");
      await this.writeState(base, "failed", { detail });
      return failure("previous_hash_mismatch", detail, { phase: "failed", rolledBack: false });
    }
    const previous = await this.runInstallerSafely("install", base.previousMsiPath, base.previousVersion);
    const rebootRequired = uninstallRebootRequired || isRebootExit(previous.code);

    if (previous.code !== MSI_SUCCESS && !isRebootExit(previous.code)) {
      detailParts.push(
        `previous installer exited with ${previous.code}${previous.detail ? ` (${previous.detail})` : ""}`,
      );
      const detail = detailParts.join("; ");
      await this.writeState(base, "failed", { detail });
      return failure("rollback_failed", `Update failed and the previous installer also failed: ${detail}`, {
        rolledBack: false,
        phase: "failed",
      });
    }

    if (previous.detail) detailParts.push(previous.detail);
    try {
      await this.service.start(this.serviceName);
    } catch (error) {
      if (!rebootRequired) {
        detailParts.push(`service start failed: ${message(error)}`);
        const detail = detailParts.join("; ");
        await this.writeState(base, "rolled_back", { detail });
        return failure("start_failed", `Rolled back to ${base.previousVersion} but the service did not start`, {
          rolledBack: true,
          phase: "rolled_back",
        });
      }
      detailParts.push(`service start failed: ${message(error)}`);
    }

    const detail = detailParts.join("; ");
    await this.writeState(base, "rolled_back", { detail, rebootRequired });
    return failure("install_failed", `Installer failed (${installDetail}); rolled back to ${base.previousVersion}`, {
      rolledBack: true,
      phase: "rolled_back",
      ...(rebootRequired ? { rebootRequired: true } : {}),
    });
  }

  /**
   * Startup inspection: a crash in prepared/installing/rolling_back leaves the
   * installed state unknown. Mark it failed and report the old phase; never
   * silently run an installer. Call this before any new apply, so no lock is
   * taken here.
   */
  async recover(): Promise<UpdateRecovery> {
    const state = await this.readState();
    if (!state) return { phase: "none", recoveredFromCrash: false };
    if (state.phase !== "prepared" && state.phase !== "installing" && state.phase !== "rolling_back") {
      return { phase: state.phase, recoveredFromCrash: false, state };
    }
    const failed = await this.writeState(stateBase(state), "failed", {
      detail: `Recovered an interrupted ${state.phase} phase; the installed state is unknown`,
    });
    return { phase: "failed", previousPhase: state.phase, recoveredFromCrash: true, state: failed };
  }

  async rollback(): Promise<UpdateApplyResult> {
    let state: ApplyState | null;
    try {
      state = await this.readState();
    } catch (error) {
      return error instanceof UpdateApplyError
        ? failure(error.code, error.message)
        : failure("io_error", message(error));
    }
    if (!state) return failure("no_applied_update", "No applied update state exists");
    if (state.phase !== "applied" && state.phase !== "reboot_required" && state.phase !== "failed") {
      return failure("no_applied_update", `Cannot roll back from phase ${state.phase}`);
    }
    if (!(await usableFile(state.previousMsiPath))) {
      return failure("rollback_unavailable", `The previous installer is missing or empty: ${state.previousMsiPath}`);
    }
    if (!(await usableFile(state.artifactPath))) {
      return failure("artifact_missing", `The applied installer is missing or empty: ${state.artifactPath}`);
    }
    // Fail before touching the service if either package no longer matches.
    if (!(await fileMatchesSha256(state.artifactPath, state.artifactSha256))) {
      return failure("artifact_hash_mismatch", "The applied installer no longer matches the recorded SHA-256");
    }
    if (!(await fileMatchesSha256(state.previousMsiPath, state.previousMsiSha256))) {
      return failure("previous_hash_mismatch", "The previous installer no longer matches the recorded SHA-256");
    }

    try {
      await mkdir(this.stateDir, { recursive: true, mode: 0o700 });
    } catch (error) {
      return failure("io_error", `Cannot create the update state directory: ${message(error)}`);
    }

    const base = stateBase(state);
    let lock: LockHandle;
    try {
      lock = await this.acquireLock();
    } catch (error) {
      return error instanceof UpdateApplyError
        ? failure(error.code, error.message)
        : failure("io_error", message(error));
    }

    try {
      await this.writeState(base, "rolling_back", { detail: `Rolling back from ${state.version}` });

      try {
        await this.service.stop(this.serviceName);
      } catch (error) {
        const detail = `service stop failed before rollback: ${message(error)}`;
        await this.service.start(this.serviceName).catch(() => undefined);
        await this.writeState(base, "failed", { detail });
        return failure("stop_failed", detail, { phase: "failed", rolledBack: false });
      }

      // Re-hash immediately before each installer operation.
      if (!(await fileMatchesSha256(state.artifactPath, state.artifactSha256))) {
        const detail = "The applied installer changed after verification; refusing to uninstall it";
        await this.service.start(this.serviceName).catch(() => undefined);
        await this.writeState(base, "failed", { detail });
        return failure("artifact_hash_mismatch", detail, { phase: "failed", rolledBack: false });
      }
      const uninstall = await this.runInstallerSafely("uninstall", state.artifactPath, state.version);
      const uninstallRebootRequired = isRebootExit(uninstall.code);
      if (uninstall.code !== MSI_SUCCESS && uninstall.code !== MSI_UNKNOWN_PRODUCT && !uninstallRebootRequired) {
        const detail = `uninstall of ${state.version} exited with ${uninstall.code}${uninstall.detail ? ` (${uninstall.detail})` : ""}`;
        await this.service.start(this.serviceName).catch(() => undefined);
        await this.writeState(base, "failed", { detail });
        return failure("rollback_failed", detail, { phase: "failed", rolledBack: false });
      }

      if (!(await fileMatchesSha256(state.previousMsiPath, state.previousMsiSha256))) {
        const detail = "The previous installer changed after verification; refusing to install it";
        await this.service.start(this.serviceName).catch(() => undefined);
        await this.writeState(base, "failed", { detail });
        return failure("previous_hash_mismatch", detail, { phase: "failed", rolledBack: false });
      }
      const install = await this.runInstallerSafely("install", state.previousMsiPath, state.previousVersion);
      if (install.code !== MSI_SUCCESS && !isRebootExit(install.code)) {
        const detail = `installing ${state.previousVersion} exited with ${install.code}${install.detail ? ` (${install.detail})` : ""}`;
        await this.service.start(this.serviceName).catch(() => undefined);
        await this.writeState(base, "failed", { detail });
        return failure("rollback_failed", detail, { phase: "failed", rolledBack: false });
      }

      const rebootRequired = uninstallRebootRequired || isRebootExit(install.code);
      let startDetail: string | undefined;
      try {
        await this.service.start(this.serviceName);
      } catch (error) {
        startDetail = `service start failed: ${message(error)}`;
        if (!rebootRequired) {
          await this.writeState(base, "rolled_back", { detail: startDetail });
          return failure("start_failed", `Rolled back to ${state.previousVersion} but the service did not start`, {
            rolledBack: true,
            phase: "rolled_back",
          });
        }
      }

      await this.writeState(base, "rolled_back", {
        rebootRequired,
        ...(startDetail ? { detail: startDetail } : {}),
      });
      return {
        ok: true,
        phase: "rolled_back",
        version: state.previousVersion,
        artifactPath: state.previousMsiPath,
        previousMsiPath: state.previousMsiPath,
        ...(rebootRequired ? { rebootRequired: true } : {}),
      };
    } catch (error) {
      const detail = message(error);
      await this.writeState(base, "failed", { detail }).catch(() => undefined);
      return error instanceof UpdateApplyError
        ? failure(error.code, error.message, { phase: "failed" })
        : failure("io_error", detail, { phase: "failed" });
    } finally {
      await lock.release();
    }
  }
}
