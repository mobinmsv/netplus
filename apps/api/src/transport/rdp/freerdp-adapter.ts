/**
 * FreeRDP process adapter (BUILD_ONLY).
 *
 * What this does today:
 *   - validates a target and builds a FreeRDP 3.x command line
 *   - launches `sdl-freerdp.exe` as an isolated child process, without a shell
 *   - passes the password over stdin (`-from-stdin`), never on argv, never in
 *     logs, never in an error message
 *   - tracks exit state and can kill the whole process tree
 *
 * What it does NOT do, and must not be claimed to do:
 *   - deliver the RDP desktop to a browser: FreeRDP renders into its own
 *     window; there is no frame/encode/WebRTC bridge here
 *   - authenticate against a real RDS host (no RDS/VM host exists in this
 *     environment); runtime acceptance is BLOCKED, see DESIGN.md
 *   - implement licensing: concurrent Windows sessions still require correctly
 *     licensed RDS or VM isolation
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { z } from "zod";

import { TransportUnavailableError } from "../types.js";

const HOST_PATTERN = /^[A-Za-z0-9:.[\]_-]+$/;
const BLOCKED_ARG_PATTERNS = [/^[-/]p:/i, /^[-/]args-from:/i, /^[-/]from-stdin/i, /^[-/]v:/i, /^[-/]u:/i, /^[-/]d:/i];

const extraArgSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !/[\r\n\u0000]/.test(value), "argument must not contain control characters")
  .refine(
    (value) => !BLOCKED_ARG_PATTERNS.some((pattern) => pattern.test(value)),
    "argument would override a managed credential/target option",
  );

export const freeRdpTargetSchema = z.object({
  host: z
    .string()
    .min(1)
    .max(253)
    .regex(HOST_PATTERN, "host must be a hostname or IP address without whitespace"),
  port: z.number().int().min(1).max(65535).default(3389),
  username: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => !/[\r\n\u0000]/.test(value), "username must not contain control characters"),
  domain: z
    .string()
    .max(256)
    .refine((value) => !/[\r\n\u0000]/.test(value), "domain must not contain control characters")
    .optional(),
  width: z.number().int().min(640).max(7680).default(1920),
  height: z.number().int().min(480).max(4320).default(1080),
  security: z.enum(["nla", "tls", "rdp", "negotiate"]).default("nla"),
  certificate: z.enum(["tofu", "deny", "ignore"]).default("tofu"),
  extraArgs: z.array(extraArgSchema).max(32).default([]),
});

export type FreeRdpTargetInput = z.input<typeof freeRdpTargetSchema>;
export type FreeRdpTarget = z.output<typeof freeRdpTargetSchema>;

/**
 * Build the argv for `sdl-freerdp.exe`.
 *
 * The password is intentionally absent: it is written to stdin after spawn and
 * consumed by `-from-stdin`. Tests assert this invariant.
 */
export function buildFreeRdpArgs(input: FreeRdpTargetInput): string[] {
  const target = freeRdpTargetSchema.parse(input);
  return [
    `-v:${target.host}:${target.port}`,
    `-u:${target.username}`,
    ...(target.domain && target.domain.length > 0 ? [`-d:${target.domain}`] : []),
    `-w:${target.width}`,
    `-h:${target.height}`,
    `-sec:${target.security}`,
    `-cert:${target.certificate}`,
    "-from-stdin",
    "-log-level:ERROR",
    ...target.extraArgs,
  ];
}

/** Mask any credential-bearing option that might reach a log sink. */
export function redactFreeRdpArgs(args: readonly string[]): string[] {
  return args.map((arg) => (/^[-/]p:/i.test(arg) ? `-p:${"*".repeat(8)}` : arg));
}

export interface FreeRdpExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderr: string;
}

export interface FreeRdpHandle {
  readonly pid: number | undefined;
  readonly args: readonly string[];
  readonly running: boolean;
  waitForExit(timeoutMs?: number): Promise<FreeRdpExit>;
  stderrTail(): string;
  stop(): Promise<void>;
}

export interface FreeRdpLaunchOptions {
  readonly binaryPath: string;
  readonly target: FreeRdpTargetInput;
  /** Written to stdin and then dropped; never placed on argv or in messages. */
  readonly password: string;
  readonly stopTimeoutMs?: number;
}

const STDERR_LIMIT = 16 * 1024;

export function startFreeRdp(options: FreeRdpLaunchOptions): FreeRdpHandle {
  const target = freeRdpTargetSchema.parse(options.target);

  if (options.password.length === 0) {
    throw new TransportUnavailableError("freerdp_missing_password", "FreeRDP launch requires a non-empty password (stdin only)");
  }
  if (!existsSync(options.binaryPath)) {
    throw new TransportUnavailableError(
      "freerdp_binary_missing",
      `FreeRDP binary not found at ${options.binaryPath}; see tools/freerdp/VERSION.txt`,
    );
  }

  const args = buildFreeRdpArgs(target);
  const child: ChildProcessWithoutNullStreams = spawn(options.binaryPath, args, {
    windowsHide: true,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stderr = "";
  let spawnError: Error | null = null;
  let closed = false;

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_LIMIT);
  });
  // stdout is drained so the child never blocks on a full pipe.
  child.stdout.resume();

  child.on("error", (error) => {
    spawnError = error;
  });

  const exitPromise = new Promise<FreeRdpExit>((resolve, reject) => {
    child.on("close", (code, signal) => {
      closed = true;
      if (spawnError) {
        reject(spawnError);
        return;
      }
      resolve({ code, signal, stderr });
    });
  });
  // Callers may never await waitForExit; keep an unhandled rejection away.
  exitPromise.catch(() => {});

  try {
    child.stdin.write(`${options.password}\n`);
    child.stdin.end();
  } catch {
    // The child may exit before it reads stdin; the exit result is authoritative.
  }

  const stopTimeoutMs = options.stopTimeoutMs ?? 5_000;

  return {
    pid: child.pid,
    args,
    get running() {
      return !closed && child.exitCode === null && child.signalCode === null;
    },
    waitForExit(timeoutMs = 20_000) {
      return new Promise<FreeRdpExit>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`FreeRDP did not exit within ${timeoutMs} ms`)), timeoutMs);
        exitPromise.then(
          (result) => {
            clearTimeout(timer);
            resolve(result);
          },
          (error: unknown) => {
            clearTimeout(timer);
            reject(error);
          },
        );
      });
    },
    stderrTail() {
      return stderr;
    },
    async stop() {
      if (!this.running) return;
      const pid = child.pid;
      if (process.platform === "win32" && pid !== undefined) {
        await new Promise<void>((resolve) => {
          const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
            windowsHide: true,
            shell: false,
            stdio: "ignore",
          });
          killer.on("close", () => resolve());
          killer.on("error", () => {
            try {
              child.kill();
            } catch {
              /* ignore */
            }
            resolve();
          });
        });
      } else {
        try {
          child.kill("SIGTERM");
        } catch {
          /* ignore */
        }
      }
      await Promise.race([exitPromise.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, stopTimeoutMs))]);
      if (this.running) {
        try {
          child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }
    },
  };
}

/** Run `sdl-freerdp.exe -version` and return the reported version. */
export function probeFreeRdpVersion(binaryPath: string, timeoutMs = 10_000): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    if (!existsSync(binaryPath)) {
      reject(
        new TransportUnavailableError("freerdp_binary_missing", `FreeRDP binary not found at ${binaryPath}`),
      );
      return;
    }
    const child = spawn(binaryPath, ["-version"], { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      reject(new Error(`FreeRDP version probe timed out after ${timeoutMs} ms`));
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => {
      clearTimeout(timer);
      const match = /This is FreeRDP version (\S+)/.exec(output);
      const version = match?.[1];
      if (version) resolve(version);
      else reject(new Error("FreeRDP version output was not recognised"));
    });
  });
}
