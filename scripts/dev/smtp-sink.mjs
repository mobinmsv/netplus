#!/usr/bin/env node
/**
 * Dev-only SMTP sink for NetPlus notifications.
 *
 * It implements just enough SMTP to exercise the real transport path locally:
 * EHLO/HELO, MAIL FROM, RCPT TO, DATA, RSET, NOOP, QUIT. There is no AUTH and no
 * TLS, and it refuses to bind anything except 127.0.0.1. Accepted messages are
 * written under .data/smtp-sink/ as .eml plus an index.json. Never expose this
 * process to a network; it is a local test fixture, not a mail server.
 *
 * Usage:
 *   node scripts/dev/smtp-sink.mjs
 *   node scripts/dev/smtp-sink.mjs --port 2525 --out .data/smtp-sink
 *   node scripts/dev/smtp-sink.mjs --port 0          # ephemeral, prints the port
 *
 * Env fallbacks: SMTP_SINK_PORT, SMTP_SINK_OUT.
 */
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, chmod, readFile } from "node:fs/promises";
import { resolve } from "node:path";

const LOOPBACK = "127.0.0.1";
const MAX_MESSAGE_BYTES = 10 * 1024 * 1024;
const MAX_LINE_BYTES = 64 * 1024;

function readArg(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1] !== undefined) return process.argv[index + 1];
  return fallback;
}

function parsePort(raw) {
  if (!/^\d{1,5}$/.test(String(raw))) throw new Error("port must be an integer between 0 and 65535");
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("port must be between 0 and 65535");
  return port;
}

const port = parsePort(readArg("--port", process.env.SMTP_SINK_PORT ?? "2525"));
const outDir = resolve(readArg("--out", process.env.SMTP_SINK_OUT ?? ".data/smtp-sink"));
const indexPath = resolve(outDir, "index.json");

await mkdir(outDir, { recursive: true });
// Create an empty index eagerly so operators/tests can see the fixture shape
// before the first message. Do not overwrite a previous index.
try {
  await writeFile(indexPath, "[]\n", { flag: "wx" });
} catch (error) {
  if (error?.code !== "EEXIST") throw error;
}

/** Serializes index read/modify/write so two connections cannot lose entries. */
let indexQueue = Promise.resolve();
function appendIndex(entry) {
  indexQueue = indexQueue.then(async () => {
    let index = [];
    try {
      const text = await readFile(indexPath, "utf8");
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) index = parsed;
    } catch {
      index = [];
    }
    index.push(entry);
    await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`, "utf8");
    await chmod(indexPath, 0o600).catch(() => undefined);
  });
  return indexQueue;
}

function extractPath(raw) {
  // Accept "<user@example.test>" and bare addresses; drop SMTP parameters.
  return String(raw ?? "")
    .trim()
    .replace(/^</, "")
    .replace(/>.*$/, "")
    .split(/\s+/)[0]
    ?.trim() ?? "";
}

function subjectFrom(message) {
  const match = /(?:^|\r\n)Subject:[ \t]*([^\r\n]{0,998})/i.exec(message);
  return match?.[1] ?? "";
}

function createSession(socket) {
  let buffer = "";
  let inData = false;
  let dataLines = [];
  let dataBytes = 0;
  let from = null;
  let recipients = [];

  const reply = (line) => {
    if (!socket.destroyed) socket.write(`${line}\r\n`);
  };

  const resetEnvelope = () => {
    inData = false;
    dataLines = [];
    dataBytes = 0;
    from = null;
    recipients = [];
  };

  const finishData = async () => {
    const message = dataLines.join("");
    const id = `${Date.now()}-${randomUUID()}`;
    const file = `${id}.eml`;
    const entry = {
      id,
      file,
      from: from ?? "",
      to: [...recipients],
      subjectRaw: subjectFrom(message),
      sizeBytes: Buffer.byteLength(message, "utf8"),
      receivedAt: new Date().toISOString(),
      remoteAddress: socket.remoteAddress ?? "",
    };
    try {
      const filePath = resolve(outDir, file);
      await writeFile(filePath, message, { encoding: "utf8", flag: "wx", mode: 0o600 });
      await chmod(filePath, 0o600).catch(() => undefined);
      await appendIndex(entry);
      console.log(`[smtp-sink] accepted ${entry.sizeBytes} B from ${from} to ${recipients.length} recipient(s) -> ${file}`);
      resetEnvelope();
      reply("250 2.0.0 message accepted");
    } catch (error) {
      console.warn(`[smtp-sink] could not persist message: ${error?.message ?? "unknown error"}`);
      resetEnvelope();
      reply("451 4.3.0 local storage error");
    }
  };

  const handleDataLine = (line) => {
    if (line === ".") {
      inData = false;
      void finishData();
      return;
    }
    dataBytes += Buffer.byteLength(line, "utf8") + 2;
    if (dataBytes > MAX_MESSAGE_BYTES) {
      resetEnvelope();
      reply("552 5.3.4 message too large");
      return;
    }
    // RFC 5321 dot-stuffing: a line beginning with ".." represents ".".
    dataLines.push(`${line.startsWith(".") ? line.slice(1) : line}\r\n`);
  };

  const handleCommand = (line) => {
    if (line.length > MAX_LINE_BYTES) {
      reply("500 5.5.2 line too long");
      return;
    }
    const upper = line.toUpperCase();
    if (upper === "QUIT") {
      reply("221 2.0.0 bye");
      socket.end();
      return;
    }
    if (upper === "NOOP") {
      reply("250 2.0.0 ok");
      return;
    }
    if (upper === "RSET") {
      resetEnvelope();
      reply("250 2.0.0 reset");
      return;
    }
    if (upper.startsWith("EHLO ")) {
      resetEnvelope();
      // No AUTH, no STARTTLS: the sink is loopback-only and dev-only.
      reply("250-smtp-sink.local");
      reply("250-SIZE 10485760");
      reply("250 8BITMIME");
      return;
    }
    if (upper.startsWith("HELO ")) {
      resetEnvelope();
      reply("250 smtp-sink.local");
      return;
    }
    if (upper.startsWith("MAIL FROM:")) {
      from = extractPath(line.slice("MAIL FROM:".length));
      recipients = [];
      reply("250 2.1.0 ok");
      return;
    }
    if (upper.startsWith("RCPT TO:")) {
      if (!from) {
        reply("503 5.5.1 need MAIL FROM first");
        return;
      }
      const recipient = extractPath(line.slice("RCPT TO:".length));
      if (!recipient) {
        reply("501 5.1.3 bad recipient");
        return;
      }
      recipients.push(recipient);
      reply("250 2.1.5 ok");
      return;
    }
    if (upper === "DATA") {
      if (!from || recipients.length === 0) {
        reply("503 5.5.1 need MAIL FROM and RCPT TO first");
        return;
      }
      inData = true;
      dataLines = [];
      dataBytes = 0;
      reply("354 end data with <CR><LF>.<CR><LF>");
      return;
    }
    reply("502 5.5.2 command not implemented");
  };

  socket.setEncoding("utf8");
  socket.write("220 smtp-sink.local ESMTP NetPlus dev sink (no TLS/auth)\r\n");
  socket.on("data", (chunk) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      let line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (inData) handleDataLine(line);
      else handleCommand(line);
      newline = buffer.indexOf("\n");
    }
    if (buffer.length > MAX_LINE_BYTES) {
      buffer = "";
      reply("500 5.5.2 line too long");
    }
  });
  socket.on("error", (error) => {
    // Do not print message content; only the transport-level error.
    console.warn(`[smtp-sink] connection error: ${error?.code ?? error?.message ?? "unknown"}`);
  });
}

const server = createServer(createSession);
server.on("error", (error) => {
  console.error(`[smtp-sink] cannot listen on ${LOOPBACK}:${port}: ${error?.message ?? error}`);
  process.exitCode = 1;
});
server.listen(port, LOOPBACK, () => {
  const actual = server.address();
  const listeningPort = typeof actual === "object" && actual ? actual.port : port;
  console.log("SMTP sink (DEV ONLY, no TLS/auth, loopback only)");
  console.log(`messages: ${outDir}`);
  console.log(`SMTP_SINK_READY port=${listeningPort}`);
});

function shutdown(signal) {
  console.log(`[smtp-sink] ${signal}; stopping`);
  server.close(() => process.exit(0));
  // Do not let an idle keep-alive connection block process exit.
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
