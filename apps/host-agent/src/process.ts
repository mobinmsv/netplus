import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import koffi from "koffi";

export interface LaunchSpec {
  executablePath: string;
  arguments: string;
  workingDirectory: string;
  environment: Record<string, string>;
}

export interface LaunchedProcess {
  child: ChildProcess;
  pid: number;
  job: JobHandle | null;
  terminate: () => Promise<void>;
  /** Registers a one-shot exit listener without coupling callers to ChildProcess. */
  onExit: (listener: (code: number | null) => void) => void;
}

/** A Win32 Job Object keeps the launched application tree inside one killable boundary. */
export interface JobHandle {
  handle: unknown;
  close: () => void;
  terminate: () => void;
}

const kernel32 = koffi.load("kernel32.dll");
const CreateJobObjectW = kernel32.func("void* __stdcall CreateJobObjectW(void *lpJobAttributes, const char *lpName)");
const SetInformationJobObject = kernel32.func("bool __stdcall SetInformationJobObject(void *hJob, int JobObjectInformationClass, void *lpJobObjectInformation, uint32 cbJobObjectInformationLength)");
const AssignProcessToJobObject = kernel32.func("bool __stdcall AssignProcessToJobObject(void *hJob, void *hProcess)");
const OpenProcess = kernel32.func("void* __stdcall OpenProcess(uint32 dwDesiredAccess, bool bInheritHandle, uint32 dwProcessId)");
const TerminateJobObject = kernel32.func("bool __stdcall TerminateJobObject(void *hJob, uint32 uExitCode)");
const CloseHandle = kernel32.func("bool __stdcall CloseHandle(void *hObject)");

function createKillOnCloseJob(): JobHandle | null {
  try {
    const handle = CreateJobObjectW(null, null);
    if (!handle) return null;
    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION is 144 bytes on x64.
    // LimitFlags lives at offset 16; JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000.
    const info = Buffer.alloc(144);
    info.writeUInt32LE(0x2000, 16);
    const ok = SetInformationJobObject(handle, 9, info, info.length);
    if (!ok) {
      CloseHandle(handle);
      return null;
    }
    return {
      handle,
      close: () => {
        try {
          CloseHandle(handle);
        } catch {
          /* ignore */
        }
      },
      terminate: () => {
        try {
          TerminateJobObject(handle, 1);
        } catch {
          /* ignore */
        }
      },
    };
  } catch (error) {
    console.warn("[process] job object unavailable, falling back to taskkill", (error as Error).message);
    return null;
  }
}

function assignToJob(job: JobHandle | null, pid: number): void {
  if (!job) return;
  try {
    const processHandle = OpenProcess(0x0100 | 0x0001 | 0x1000, false, pid);
    if (!processHandle) {
      console.warn(`[process] could not open pid ${pid} for job assignment; taskkill fallback remains`);
      return;
    }
    const assigned = AssignProcessToJobObject(job.handle, processHandle);
    CloseHandle(processHandle);
    if (!assigned) {
      console.warn(`[process] could not assign pid ${pid} to the job object; taskkill fallback remains`);
    }
  } catch {
    /* fallback covers cleanup */
  }
}

/** Quotes a single Windows argument without invoking a shell. */
export function quoteWindowsArg(value: string): string {
  if (value.length === 0) return '""';
  if (!/[\s"]/.test(value)) return value;
  let out = '"';
  let slashes = 0;
  for (const char of value) {
    if (char === "\\") {
      slashes++;
    } else if (char === '"') {
      out += "\\".repeat(slashes * 2 + 1) + '"';
      slashes = 0;
    } else {
      out += "\\".repeat(slashes) + char;
      slashes = 0;
    }
  }
  out += "\\".repeat(slashes * 2) + '"';
  return out;
}

/** Parses a fixed administrator-provided argument string. Never user-supplied. */
export function parseArguments(input: string): string[] {
  const args: string[] = [];
  let current = "";
  let quoted = false;
  let hasContent = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (char === "\\" && input[i + 1] === '"') {
      current += '"';
      i++;
      hasContent = true;
    } else if (char === '"') {
      quoted = !quoted;
      hasContent = true;
    } else if (/\s/.test(char) && !quoted) {
      if (hasContent) {
        args.push(current);
        current = "";
        hasContent = false;
      }
    } else {
      current += char;
      hasContent = true;
    }
  }
  if (quoted) throw new Error("Argument string has an unterminated quote");
  if (hasContent) args.push(current);
  return args;
}

export function launchProcess(spec: LaunchSpec): LaunchedProcess {
  if (!/^[a-zA-Z]:[\\/]|^\\\\/.test(spec.executablePath)) throw new Error("Executable path must be absolute");
  if (!existsSync(spec.executablePath)) throw new Error(`Executable does not exist: ${spec.executablePath}`);
  const args = parseArguments(spec.arguments);
  const cwd = spec.workingDirectory && existsSync(spec.workingDirectory) ? spec.workingDirectory : undefined;
  const job = createKillOnCloseJob();
  // Closing the job handle is what triggers JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
  // so every path that ends a launch (explicit termination, natural exit, spawn
  // failure) must dispose it. Do it once and only once.
  let jobClosed = false;
  const disposeJob = () => {
    if (jobClosed) return;
    jobClosed = true;
    try {
      job?.terminate();
    } catch {
      /* ignore */
    }
    job?.close();
  };
  let terminated = false;
  const child = (() => {
    try {
      return spawn(spec.executablePath, args, {
        cwd,
        env: { ...process.env, ...spec.environment },
        windowsHide: false,
        shell: false,
        stdio: "ignore",
        detached: false,
      });
    } catch (error) {
      disposeJob();
      throw error;
    }
  })();
  // A spawn failure can be emitted asynchronously; without this listener Node
  // turns it into an uncaught exception. Cleanup is idempotent.
  child.once("error", () => {
    if (!terminated) disposeJob();
  });
  if (!child.pid) {
    disposeJob();
    throw new Error("Process did not start");
  }
  assignToJob(job, child.pid);
  // Regression: when the root process exits on its own, descendants it created
  // (helpers, installers, launchers) may still be alive in the job. Without this
  // handler the job handle stayed open forever, KILL_ON_JOB_CLOSE never fired,
  // and the orphaned tree survived the session. Terminating/closing the job on
  // natural exit makes the session's process tree end with the session.
  child.once("exit", () => {
    if (!terminated) disposeJob();
  });
  const terminate = async () => {
    if (terminated) return;
    terminated = true;
    if (!child.pid) {
      disposeJob();
      return;
    }
    try {
      job?.terminate();
    } catch {
      /* fallback below */
    }
    if (child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
          killer.on("close", () => resolve());
          killer.on("error", () => resolve());
        }, 600);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    disposeJob();
  };
  return {
    child,
    pid: child.pid,
    job,
    terminate,
    onExit: (listener) => {
      if (child.exitCode !== null) {
        listener(child.exitCode);
        return;
      }
      child.once("exit", (code) => listener(code));
    },
  };
}
