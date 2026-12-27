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

/** Windows input locale identifier (e.g. 0x409 US, 0x429 Persian) the session starts with. */
export function keyboardLayout(layoutId: number): Extension {
  return new Extension("keyboard_layout", layoutId);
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

/** RDP audio output (RDPSND): PCM16 wave, protocol volume and close messages. */
export function audioPlayback(callback: (message: unknown) => void): Extension {
  return new Extension("audio_playback", callback);
}

export interface RedirectedPrinter {
  name: string;
  driverName?: string;
  deviceId?: number;
  isDefault?: boolean;
  network?: boolean;
}

export function printers(list: RedirectedPrinter[]): Extension {
  return new Extension("printers", list);
}

export function printerName(name: string): Extension {
  return new Extension("printer_name", name);
}

export function printerDriverName(driverName: string): Extension {
  return new Extension("printer_driver_name", driverName);
}

export function printerDeviceId(id: number): Extension {
  return new Extension("printer_device_id", id);
}

export interface PrintJobStreamCallbacks {
  onJobStart?: (fileId: number, deviceId: number) => void;
  onJobData: (fileId: number, chunk: Uint8Array) => void;
  onJobComplete: (fileId: number) => void;
  onJobError?: (fileId: number) => void;
  onPrinterAnnounced?: (deviceId: number, accepted: boolean, resultCode: number) => void;
}

export function printJobStreamCallbacks(callbacks: PrintJobStreamCallbacks): Extension {
  return new Extension("print_job_stream_callbacks", callbacks);
}

export interface RedirectedDrive {
  deviceId: number;
  name: string;
}

export function drives(list: RedirectedDrive[]): Extension {
  return new Extension("drives", list);
}

export interface DriveStat {
  name?: string;
  dir: boolean;
  size: number;
  created: number;
  accessed: number;
  written: number;
  changed: number;
  attributes?: number;
  deletePending?: boolean;
}

export type DriveRequest = {
  id: number;
  deviceId: number;
  fileId: number;
} & (
  | {
      op: "create";
      path: string;
      desiredAccess: number;
      disposition: number;
      options: number;
      attributes: number;
      shareAccess: number;
    }
  | { op: "close" | "stat" | "volume" | "reset" }
  | { op: "read"; offset: number; length: number }
  | { op: "write"; offset: number; data: Uint8Array }
  | { op: "list"; path: string }
  | { op: "setBasic"; created: number; accessed: number; written: number; changed: number; attributes: number }
  | { op: "setSize"; size: number }
  | { op: "setDelete"; delete: boolean }
  | { op: "rename"; to: string; replace: boolean }
  | { op: "announced"; accepted: boolean; resultCode: number }
);

export interface DriveReply {
  id: number;
  status: number;
  fileId?: number;
  information?: number;
  data?: Uint8Array;
  length?: number;
  stat?: DriveStat;
  entries?: DriveStat[];
  total?: number;
  free?: number;
}

export function driveRequestCallback(callback: (request: DriveRequest) => void): Extension {
  return new Extension("drive_request_callback", callback);
}

export function driveReply(reply: DriveReply): Extension {
  return new Extension("drive_reply", reply);
}

export function camera(callback: (message: unknown) => void): Extension {
  return new Extension("camera", callback);
}

export function cameraName(name: string): Extension {
  return new Extension("camera_name", name);
}

export function cameraSample(frame: Uint8Array): Extension {
  return new Extension("camera_sample", frame);
}

export function cameraWanted(): Extension {
  return new Extension("camera_wanted", null);
}
