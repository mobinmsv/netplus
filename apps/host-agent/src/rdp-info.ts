import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import type { HostRdpInfo } from "@netplus/shared";
import { HOST_RDP_CERT_PATTERN } from "@netplus/shared";
import { currentTokenElevation } from "./wts-session.js";

const RDP_TCP_KEY =
  "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp";
const X224_CONNECTION_REQUEST = Buffer.from(
  "030000130ee000000000000100080003000000",
  "hex",
);
const MAX_X224_RESPONSE = 4096;

export type RdpInfoReport =
  | { readonly ok: true; readonly info: HostRdpInfo }
  | { readonly ok: false; readonly error: string };

export function parseRdpPortOutput(output: string): number | null {
  const match = output.match(/PortNumber\s+REG_DWORD\s+(0x[0-9a-f]+|\d+)/i);
  if (!match?.[1]) return null;
  const value = match[1].toLowerCase().startsWith("0x")
    ? Number.parseInt(match[1].slice(2), 16)
    : Number.parseInt(match[1], 10);
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null;
}

export function sha256CertificateLeaf(der: Buffer): string {
  return createHash("sha256").update(der).digest("hex");
}

function runRegQuery(args: string[], timeoutMs = 8_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "reg.exe",
      args,
      { encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout ?? ""));
      },
    );
  });
}

export async function readRdpPort(): Promise<number> {
  try {
    const output = await runRegQuery(["query", RDP_TCP_KEY, "/v", "PortNumber"]);
    const port = parseRdpPortOutput(output);
    if (port) return port;
  } catch {
    /* fall through to the standard port */
  }
  return 3389;
}

function probeLeafCertificate(port: number, timeoutMs = 6_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let buffer = Buffer.alloc(0);
    let settled = false;
    let tlsSocket: tls.TLSSocket | null = null;
    const timer = setTimeout(() => finish(new Error("RDP TLS probe timed out")), timeoutMs);
    const finish = (error: Error | null, leaf?: Buffer): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        tlsSocket?.destroy();
      } catch {
        /* already closed */
      }
      try {
        socket.destroy();
      } catch {
        /* already closed */
      }
      if (error) reject(error);
      else resolve(leaf!);
    };
    socket.setNoDelay(true);
    socket.once("error", (error) => finish(error));
    socket.once("connect", () => socket.write(X224_CONNECTION_REQUEST));
    socket.on("data", (chunk: Buffer) => {
      if (settled) return;
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4) return;
      if (buffer[0] !== 0x03) {
        finish(new Error("RDP listener did not answer with TPKT"));
        return;
      }
      const length = buffer.readUInt16BE(2);
      if (length < 4 || length > MAX_X224_RESPONSE) {
        finish(new Error("RDP listener returned an invalid X.224 length"));
        return;
      }
      if (buffer.length < length) return;
      socket.removeAllListeners("data");
      const rest = buffer.subarray(length);
      if (rest.length > 0) socket.unshift(rest);
      socket.pause();
      tlsSocket = tls.connect({ socket, rejectUnauthorized: false });
      tlsSocket.once("secureConnect", () => {
        try {
          const raw = tlsSocket?.getPeerCertificate(true).raw;
          if (!raw || raw.length === 0) finish(new Error("RDP TLS peer certificate missing"));
          else finish(null, Buffer.from(raw));
        } catch (error) {
          finish(error instanceof Error ? error : new Error("RDP TLS certificate read failed"));
        }
      });
      tlsSocket.once("error", (error) => finish(error));
    });
  });
}

export async function collectRdpInfo(): Promise<RdpInfoReport> {
  if (process.platform !== "win32") {
    return { ok: false, error: "UNSUPPORTED_PLATFORM" };
  }
  try {
    const port = await readRdpPort();
    const leaf = await probeLeafCertificate(port);
    const certificateSha256 = sha256CertificateLeaf(leaf);
    if (!HOST_RDP_CERT_PATTERN.test(certificateSha256)) {
      return { ok: false, error: "RDP_CERTIFICATE_INVALID" };
    }
    const managementElevated = currentTokenElevation()?.elevated === true;
    return { ok: true, info: { port, certificateSha256, managementElevated } };
  } catch (error) {
    return {
      ok: false,
      error: (error instanceof Error ? error.message : "RDP_INFO_FAILED").slice(0, 200),
    };
  }
}
