import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import * as net from "node:net";
import * as tls from "node:tls";

/**
 * Minimal SMTP submission client used by notification delivery.
 *
 * Deliberately dependency-free: the project already carries enough supply-chain
 * surface, and the feature only needs EHLO/STARTTLS/AUTH/MAIL/RCPT/DATA. It is
 * not a general MIME toolkit. Anything that is not a plain UTF-8 text message
 * (attachments, HTML alternatives, DSNs) is out of scope and must not be
 * claimed as supported.
 *
 * Security rules:
 * - TLS is required by default; a plaintext authenticated session needs both
 *   NOTIFICATION_SMTP_ALLOW_INSECURE=true and a non-production deployment.
 * - Recipients and header values are rejected if they contain CR/LF, which
 *   prevents header injection through an administrator-supplied address.
 * - The password is only kept in this process; it is never logged or persisted.
 */
export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
  allowInsecure: boolean;
  user: string | null;
  password: string | null;
  from: string;
  fromName: string;
  timeoutMs: number;
}

export interface SmtpMessage {
  to: string[];
  subject: string;
  text: string;
}

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
const HEADER_UNSAFE_RE = /[\r\n\u0000]/;

function envBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return value === "true" || value === "1";
}

function envInt(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

/**
 * Resolves SMTP submission settings from the environment only. A username
 * without a password is treated as unconfigured instead of failing at send
 * time: a broken channel must show as disabled, not as a deceptive "sent".
 */
export function loadSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const host = env.NOTIFICATION_SMTP_HOST?.trim() ?? "";
  const from = env.NOTIFICATION_SMTP_FROM?.trim() ?? "";
  if (!host || !from) return null;
  if (HEADER_UNSAFE_RE.test(host) || HEADER_UNSAFE_RE.test(from)) return null;
  if (!EMAIL_RE.test(from)) return null;
  const user = env.NOTIFICATION_SMTP_USER?.trim() || null;
  const password = env.NOTIFICATION_SMTP_PASSWORD || null;
  if (user && !password) return null;
  const port = envInt(env.NOTIFICATION_SMTP_PORT, 587, 1, 65535);
  const secure = envBool(env.NOTIFICATION_SMTP_SECURE, port === 465);
  return {
    host,
    port,
    secure,
    requireTls: envBool(env.NOTIFICATION_SMTP_REQUIRE_TLS, true),
    allowInsecure: envBool(env.NOTIFICATION_SMTP_ALLOW_INSECURE, false),
    user,
    password,
    from,
    fromName: env.NOTIFICATION_SMTP_FROM_NAME?.trim() || "NetPlus",
    timeoutMs: envInt(env.NOTIFICATION_SMTP_TIMEOUT_MS, 15_000, 1_000, 120_000),
  };
}

function assertHeaderSafe(value: string, label: string): void {
  if (HEADER_UNSAFE_RE.test(value)) throw new Error(`invalid ${label}`);
}

function sanitizeHeaderValue(value: string, maxLength: number): string {
  return value.replace(/[\r\n\u0000]+/g, " ").trim().slice(0, maxLength);
}

function encodeHeaderValue(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function formatAddress(name: string, address: string): string {
  const safeName = sanitizeHeaderValue(name, 80);
  if (!safeName) return `<${address}>`;
  const encoded = /^[\x20-\x7e]*$/.test(safeName) ? `"${safeName.replace(/["\\]/g, "\\$&")}"` : encodeHeaderValue(safeName);
  return `${encoded} <${address}>`;
}

function dotStuff(message: string): string {
  return message
    .split("\r\n")
    .map((line) => (line.startsWith(".") ? `.${line}` : line))
    .join("\r\n");
}

function uniqueStrings(values: string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

function buildMessage(config: SmtpConfig, message: SmtpMessage): string {
  const to = uniqueStrings(message.to).filter((address) => EMAIL_RE.test(address));
  if (to.length === 0) throw new Error("no valid email recipients");
  for (const address of to) assertHeaderSafe(address, "recipient");
  const subject = sanitizeHeaderValue(message.subject, 200);
  assertHeaderSafe(subject, "subject");
  const text = message.text.replace(/\u0000/g, "").slice(0, 64 * 1024);
  const body = Buffer.from(text, "utf8")
    .toString("base64")
    .replace(/(.{76})/g, "$1\r\n");
  const headers = [
    `From: ${formatAddress(config.fromName, config.from)}`,
    `To: ${to.map((address) => `<${address}>`).join(", ")}`,
    `Subject: ${encodeHeaderValue(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${hostname() || "netplus.local"}>`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  return `${headers.join("\r\n")}\r\n\r\n${dotStuff(body)}\r\n`;
}

interface SmtpResponse {
  code: number;
  lines: string[];
}

class SmtpConnection {
  private buffer = "";
  private lines: string[] = [];
  private waiters: { resolve: (line: string) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }[] = [];
  private failure: Error | null = null;
  private closed = false;

  constructor(private socket: net.Socket | tls.TLSSocket, private timeoutMs: number) {
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      this.buffer += chunk;
      this.pump();
    });
    socket.on("error", (error) => this.fail(error));
    socket.on("close", () => {
      this.closed = true;
      if (this.waiters.length > 0) this.fail(new Error("SMTP connection closed"));
    });
  }

  get rawSocket(): net.Socket | tls.TLSSocket {
    return this.socket;
  }

  replaceSocket(socket: net.Socket | tls.TLSSocket): void {
    this.socket = socket;
    this.buffer = "";
    this.lines = [];
    this.closed = false;
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      this.buffer += chunk;
      this.pump();
    });
    socket.on("error", (error) => this.fail(error));
    socket.on("close", () => {
      this.closed = true;
      if (this.waiters.length > 0) this.fail(new Error("SMTP connection closed"));
    });
  }

  private pump(): void {
    let index = this.buffer.indexOf("\r\n");
    while (index >= 0) {
      const line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 2);
      const waiter = this.waiters.shift();
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(line);
      } else {
        this.lines.push(line);
      }
      index = this.buffer.indexOf("\r\n");
    }
  }

  private fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  private readLine(): Promise<string> {
    if (this.failure) return Promise.reject(this.failure);
    const queued = this.lines.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    if (this.closed) return Promise.reject(new Error("SMTP connection closed"));
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((waiter) => waiter.timer === timer);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error("SMTP response timeout"));
      }, this.timeoutMs);
      timer.unref?.();
      this.waiters.push({ resolve, reject, timer });
    });
  }

  async readResponse(): Promise<SmtpResponse> {
    const first = await this.readLine();
    const match = /^(\d{3})([ -])(.*)$/.exec(first);
    if (!match) throw new Error("malformed SMTP response");
    const code = Number(match[1]);
    const lines = [first.slice(4)];
    let separator = match[2];
    while (separator === "-") {
      const next = await this.readLine();
      const nextMatch = /^(\d{3})([ -])(.*)$/.exec(next);
      if (!nextMatch) throw new Error("malformed SMTP response");
      lines.push(next.slice(4));
      separator = nextMatch[2];
    }
    return { code, lines };
  }

  async command(value: string): Promise<SmtpResponse> {
    if (this.failure) throw this.failure;
    this.socket.write(`${value}\r\n`);
    return this.readResponse();
  }

  async writeData(value: string): Promise<SmtpResponse> {
    if (this.failure) throw this.failure;
    this.socket.write(value);
    return this.readResponse();
  }

  close(): void {
    try {
      this.socket.end();
    } catch {
      /* ignore */
    }
    try {
      this.socket.destroy();
    } catch {
      /* ignore */
    }
  }
}

function connectSocket(config: SmtpConfig): Promise<net.Socket | tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("SMTP connection timeout"));
    }, config.timeoutMs);
    timer.unref?.();
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("error", onError);
    };
    const socket = config.secure
      ? tls.connect({ host: config.host, port: config.port, servername: config.host, rejectUnauthorized: true })
      : net.connect({ host: config.host, port: config.port });
    socket.once(config.secure ? "secureConnect" : "connect", () => {
      cleanup();
      socket.setNoDelay(true);
      resolve(socket);
    });
    socket.once("error", onError);
  });
}

function upgradeToTls(config: SmtpConfig, socket: net.Socket | tls.TLSSocket): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const secure = tls.connect({ socket, servername: config.host, rejectUnauthorized: true });
    const timer = setTimeout(() => reject(new Error("SMTP STARTTLS timeout")), config.timeoutMs);
    timer.unref?.();
    secure.once("secureConnect", () => {
      clearTimeout(timer);
      resolve(secure);
    });
    secure.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function expect(response: SmtpResponse, allowed: number[], operation: string): void {
  if (allowed.includes(response.code)) return;
  // Deliberately omit the server text: it can contain the recipient address or
  // a provider-specific trace. The code is enough for an operator and safe to
  // persist in the delivery ledger.
  throw new Error(`SMTP ${operation} failed with status ${response.code}`);
}

async function authenticate(connection: SmtpConnection, config: SmtpConfig, capabilities: Map<string, string>): Promise<void> {
  if (!config.user || !config.password) return;
  if (!capabilities.has("AUTH")) throw new Error("SMTP server does not advertise AUTH");
  const mechanisms = (capabilities.get("AUTH") ?? "").toUpperCase().split(/\s+/);
  if (mechanisms.includes("PLAIN")) {
    const token = Buffer.from(`\u0000${config.user}\u0000${config.password}`, "utf8").toString("base64");
    expect(await connection.command(`AUTH PLAIN ${token}`), [235], "AUTH PLAIN");
    return;
  }
  if (mechanisms.includes("LOGIN")) {
    expect(await connection.command("AUTH LOGIN"), [334], "AUTH LOGIN");
    expect(await connection.command(Buffer.from(config.user, "utf8").toString("base64")), [334], "AUTH LOGIN user");
    expect(await connection.command(Buffer.from(config.password, "utf8").toString("base64")), [235], "AUTH LOGIN password");
    return;
  }
  throw new Error("SMTP server does not offer a supported AUTH mechanism");
}

function capabilitiesFrom(response: SmtpResponse): Map<string, string> {
  const capabilities = new Map<string, string>();
  for (const line of response.lines) {
    const [key, ...rest] = line.trim().split(/\s+/);
    if (!key) continue;
    capabilities.set(key.toUpperCase(), rest.join(" ").toUpperCase());
  }
  return capabilities;
}

/**
 * Sends one UTF-8 text message. Resolves only after the server accepted the
 * DATA payload (2xx); anything else rejects. It is not a delivery receipt.
 */
export async function sendSmtpMail(config: SmtpConfig, message: SmtpMessage): Promise<void> {
  for (const recipient of message.to) {
    assertHeaderSafe(recipient, "recipient");
    if (!EMAIL_RE.test(recipient)) throw new Error("invalid email recipient");
  }
  const payload = buildMessage(config, message);
  const socket = await connectSocket(config);
  const connection = new SmtpConnection(socket, config.timeoutMs);
  try {
    const greeting = await connection.readResponse();
    expect(greeting, [220], "greeting");
    let ehlo = await connection.command(`EHLO ${hostname() || "netplus.local"}`);
    expect(ehlo, [250], "EHLO");
    let capabilities = capabilitiesFrom(ehlo);

    if (!config.secure) {
      if (capabilities.has("STARTTLS")) {
        expect(await connection.command("STARTTLS"), [220], "STARTTLS");
        const secureSocket = await upgradeToTls(config, connection.rawSocket);
        connection.replaceSocket(secureSocket);
        ehlo = await connection.command(`EHLO ${hostname() || "netplus.local"}`);
        expect(ehlo, [250], "EHLO after STARTTLS");
        capabilities = capabilitiesFrom(ehlo);
      } else {
        const authenticated = Boolean(config.user && config.password);
        if (config.requireTls || (authenticated && !config.allowInsecure)) {
          throw new Error("SMTP server does not support STARTTLS; refusing to send credentials or mail in clear text");
        }
      }
    }

    await authenticate(connection, config, capabilities);
    expect(await connection.command(`MAIL FROM:<${config.from}>`), [250], "MAIL FROM");
    for (const recipient of uniqueStrings(message.to)) {
      expect(await connection.command(`RCPT TO:<${recipient}>`), [250, 251], "RCPT TO");
    }
    expect(await connection.command("DATA"), [354], "DATA");
    expect(await connection.writeData(`${payload}\r\n.\r\n`), [250], "DATA payload");
    try {
      await connection.command("QUIT");
    } catch {
      /* the message was accepted; a missing QUIT reply is not a delivery failure */
    }
  } finally {
    connection.close();
  }
}
