import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { acquireSupervisorMutex, releaseSupervisorMutex, activeConsoleSessionId, currentUserSid } from "./wts-session.js";
import type { SupervisorConfig } from "./supervisor-platform.js";
import { SessionSupervisor, DEFAULT_SUPERVISOR_OPTIONS } from "./session-supervisor.js";
import { WindowsSupervisorPlatform, defaultStateDir, printSessions } from "./supervisor-platform.js";
import { startSupervisorBridge, type SupervisorBridgeServer } from "./supervisor-bridge.js";


/**
 * Session Supervisor entrypoint.
 *
 * Intended deployment: Session 0 (LocalSystem service) supervising one worker
 * per active interactive Windows session. It can also run in the current user
 * session for lifecycle tests; in that mode WTSQueryUserToken is unavailable
 * and the platform falls back to the current user's token/process only.
 *
 * It never captures a desktop and never injects input.
 */

function loadSupervisorConfig(path: string): SupervisorConfig | null {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    const hostId = typeof raw.hostId === "string" ? raw.hostId : "";
    const server = typeof raw.server === "string" ? raw.server : "";
    const controlPublicKeyPem = typeof raw.controlPublicKeyPem === "string" ? raw.controlPublicKeyPem : "";
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(hostId) ||
      !/^https?:\/\//i.test(server) ||
      !controlPublicKeyPem.includes("BEGIN PUBLIC KEY")
    ) {
      return null;
    }
    // Only the public identity is read; the host private key is never opened.
    return { hostId, server, controlPublicKeyPem };
  } catch {
    return null;
  }
}

function usage(): string {
  return [
    "netplus-session-supervisor --config <agent.json> [options]",
    "",
    "--config <path>        Agent config (host id, server, control-plane public key)",
    "--session <id[,id]>    Restrict to specific Windows session ids (0 is refused)",
    "--worker-script <path> Worker bundle (default: worker.js next to this file)",
    "--state-dir <path>     Worker registry/lock directory",
    "--log <path>           Append structured JSON lines to this file as well as stdout",
    "--max-restarts <n>     Consecutive failures before a session is marked failed (default 5)",
    "--allow-capture        Enable worker full-desktop frame capture over IPC (default off)",
    "--allow-input          Enable worker keyboard/mouse/window operations over IPC (default off)",
    "--bridge-file <path>   Serve the loopback agent bridge (requires capture + input)",
    "--bridge-owner-sid <s> Windows SID of the only interactive user allowed to read it",
    "--print-sessions       Print discovered WTS sessions and exit",
    "--help                 Show this help",
  ].join("\n");
}

function parseArgs(argv: string[]): { values: Map<string, string>; flags: Set<string> } {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (!arg.startsWith("--")) throw new Error(`unexpected argument: ${arg}`);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      values.set(arg.slice(2), next);
      index += 1;
    } else {
      flags.add(arg.slice(2));
    }
  }
  return { values, flags };
}

async function main(): Promise<void> {
  const { values, flags } = parseArgs(process.argv.slice(2));
  if (flags.has("help")) {
    console.log(usage());
    return;
  }
  if (flags.has("print-sessions")) {
    printSessions();
    return;
  }
  if (process.platform !== "win32") {
    console.error("[supervisor] Windows is required");
    process.exitCode = 2;
    return;
  }

  const configPath = values.get("config");
  if (!configPath) {
    console.error(usage());
    process.exitCode = 2;
    return;
  }
  const rawSessionFilter = (values.get("session") ?? "").trim();
  const sessionFilter = rawSessionFilter
    ? rawSessionFilter.split(",").map((value) => {
        const id = Number(value.trim());
        if (!Number.isInteger(id) || id <= 0) throw new Error(`invalid Windows session id: ${value}`);
        return id;
      })
    : null;
  const config = loadSupervisorConfig(resolve(configPath));
  if (!config) {
    console.error(`[supervisor] config not found or invalid: ${configPath}`);
    process.exitCode = 2;
    return;
  }

  const here = dirname(fileURLToPath(import.meta.url));
  const workerScript = resolve(values.get("worker-script") ?? join(here, "worker.js"));
  if (!existsSync(workerScript)) {
    console.error(`[supervisor] worker bundle missing: ${workerScript} (run the host-agent build)`);
    process.exitCode = 2;
    return;
  }
  const isSystem = (() => {
    try {
      return currentUserSid() === "S-1-5-18";
    } catch {
      return false;
    }
  })();
  const stateDir = resolve(
    values.get("state-dir") ??
      (isSystem
        ? defaultStateDir()
        : join(process.env.LOCALAPPDATA ?? process.cwd(), "NetPlus", "supervisor")),
  );
  const maxRestarts = Number(values.get("max-restarts") ?? DEFAULT_SUPERVISOR_OPTIONS.maxConsecutiveFailures);
  if (!Number.isInteger(maxRestarts) || maxRestarts < 1 || maxRestarts > 100) {
    console.error("[supervisor] --max-restarts must be an integer between 1 and 100");
    process.exitCode = 2;
    return;
  }

  const mutexName = `${isSystem ? "Global" : "Local"}\\NetPlusSessionSupervisor-${createHash("sha256")
    .update(stateDir.toLowerCase())
    .digest("hex")
    .slice(0, 16)}`;
  const mutex = acquireSupervisorMutex(mutexName);
  if (!mutex) {
    console.error("[supervisor] cannot acquire the single-instance mutex");
    process.exitCode = 3;
    return;
  }
  if (mutex.alreadyExists) {
    console.error(`[supervisor] another supervisor already owns ${mutexName}`);
    releaseSupervisorMutex(mutex);
    process.exitCode = 3;
    return;
  }
  process.once("exit", () => releaseSupervisorMutex(mutex));

  const allowCapture = flags.has("allow-capture");
  const allowInput = flags.has("allow-input");
  const platform = new WindowsSupervisorPlatform({
    config,
    workerScript,
    nodePath: process.execPath,
    stateDir,
    logFile: values.get("log") ? resolve(values.get("log")!) : null,
    allowCapture,
    allowInput,
  });
  const supervisor = new SessionSupervisor(platform, {
    sessionFilter,
    maxConsecutiveFailures: maxRestarts,
  });
  platform.log({
    event: "supervisor_bootstrap",
    config: resolve(configPath),
    workerScript,
    stateDir,
    sessionFilter,
    isSystem,
    maxRestarts,
    allowCapture,
    allowInput,
    consoleSessionId: activeConsoleSessionId(),
  });
  await supervisor.start();

  let bridge: SupervisorBridgeServer | null = null;
  const bridgeFile = values.get("bridge-file");
  if (bridgeFile) {
    if (!allowCapture || !allowInput) {
      console.error("[supervisor] --bridge-file requires --allow-capture and --allow-input");
      await supervisor.stop("bridge_config_error");
      process.exitCode = 2;
      return;
    }
    try {
      bridge = await startSupervisorBridge({
        supervisor,
        hostId: config.hostId,
        file: resolve(bridgeFile),
        ownerSid: values.get("bridge-owner-sid") ?? null,
        log: (event) => platform.log(event),
      });
    } catch (error) {
      console.error(`[supervisor] bridge start failed: ${(error as Error).message}`);
      await supervisor.stop("bridge_start_failed");
      process.exitCode = 2;
      return;
    }
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    platform.log({ event: "supervisor_signal", signal });
    await bridge?.close();
    await supervisor.stop(`signal:${signal}`);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (reason) => {
    platform.log({ event: "supervisor_unhandled_rejection", error: reason instanceof Error ? reason.message : String(reason) });
  });
}

main().catch((error: unknown) => {
  console.error(`[supervisor] fatal: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
