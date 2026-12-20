/**
 * Thin TypeScript wrapper over the pinned IronRDP WASM backend built from
 * Devolutions/IronRDP master. It exposes the subset of the official JS wrapper
 * used by the NetPlus RDP session page, including RemoteApp/RAIL extensions.
 */
import wasmInit, {
  setup,
  DesktopSize,
  DeviceEvent,
  InputTransaction,
  SessionBuilder,
  ClipboardData,
  Extension,
} from "./pkg/ironrdp_web.js";
import type { CredentialsRequirement } from "@devolutions/iron-remote-desktop";

export async function init(logLevel: string): Promise<void> {
  await wasmInit();
  setup(logLevel);
}

export const Backend = {
  DesktopSize,
  InputTransaction,
  SessionBuilder,
  ClipboardData,
  DeviceEvent,
};

export type { CredentialsRequirement };

export interface Credentials {
  username: string;
  password: string;
  domain?: string;
  kdcProxyUrl?: string;
}

export function credentialsCallback(
  callback: (requirement: CredentialsRequirement) => Credentials | Promise<Credentials>,
): Extension {
  return new Extension("credentials_callback", callback);
}

export function gfxH264(enable: boolean): Extension {
  return new Extension("gfx_h264", enable);
}

export function clientName(name: string): Extension {
  return new Extension("client_name", name);
}

/** A program a RemoteApp session starts (MS-RDPERP Client Execute PDU). */
export interface RemoteApp {
  /** A program path, or `||alias` for a program published under that alias. */
  program: string;
  arguments?: string;
  workingDirectory?: string;
}

export function remoteApp(app: RemoteApp): Extension {
  return new Extension("remote_app", { ...app });
}

/** A RemoteApp window a taskbar would show. */
export interface RemoteAppWindow {
  id: number;
  title: string;
  state: "normal" | "minimized" | "maximized";
  active: boolean;
}

export function railWindowsCallback(callback: (windows: RemoteAppWindow[]) => void): Extension {
  return new Extension("rail_windows_callback", callback);
}

export interface RemoteAppExecuteResult {
  program: string;
  result:
    | "ok"
    | "hookNotLoaded"
    | "decodeFailed"
    | "notInAllowList"
    | "fileNotFound"
    | "fail"
    | "sessionLocked";
  code: number;
}

export function railExecuteResultCallback(
  callback: (result: RemoteAppExecuteResult) => void,
): Extension {
  return new Extension("rail_execute_result_callback", callback);
}

export type RemoteAppWindowCommand = "activate" | "restore" | "minimize" | "maximize" | "close";

export function railWindowCommand(
  windowId: number,
  command: RemoteAppWindowCommand,
): Extension {
  return new Extension("rail_window_command", { windowId, command });
}

export function railExecute(app: RemoteApp): Extension {
  return new Extension("rail_execute", { ...app });
}
