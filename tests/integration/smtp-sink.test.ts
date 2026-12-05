import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFile, readdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DefaultNotificationTransport, renderNotification } from "../../apps/api/src/services/notifications.js";
import type { SmtpConfig } from "../../apps/api/src/services/smtp.js";

interface SinkMessage {
  file: string;
  from: string;
  to: string[];
  sizeBytes: number;
  receivedAt: string;
  subjectRaw: string;
}

interface Sink {
  child: ChildProcessWithoutNullStreams;
  port: number;
  outDir: string;
  stderr: string[];
}

function waitForReady(child: ChildProcessWithoutNullStreams, stderr: string[]): Promise<number> {
  return new Promise((resolveReady, reject) => {
    let stdout = "";
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`smtp sink did not become ready; stderr=${stderr.join("").slice(-1000)}`));
    }, 15_000);
    const onData = (chunk: Buffer | string) => {
      stdout += String(chunk);
      const match = /SMTP_SINK_READY port=(\d+)/.exec(stdout);
      if (match) {
        cleanup();
        resolveReady(Number(match[1]));
      }
    };
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`smtp sink exited before ready (code=${code}); stderr=${stderr.join("").slice(-1000)}`));
    };
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off("data", onData);
      child.off("exit", onExit);
    };
    child.stdout.on("data", (chunk: Buffer) => onData(chunk));
    child.once("exit", onExit);
  });
}

describe("local SMTP sink", () => {
  let sink: Sink | null = null;

  beforeAll(async () => {
    const outDir = await mkdtemp(join(tmpdir(), "netplus-smtp-sink-"));
    const stderr: string[] = [];
    const child = spawn(
      process.execPath,
      [resolve("scripts/dev/smtp-sink.mjs"), "--port", "0", "--out", outDir],
      { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    child.stderr.on("data", (chunk: Buffer) => stderr.push(String(chunk)));
    const port = await waitForReady(child, stderr);
    sink = { child, port, outDir, stderr };
  });

  afterAll(async () => {
    const active = sink;
    if (active && !active.child.killed) {
      active.child.kill();
      await new Promise<void>((resolveExit) => {
        if (active.child.exitCode !== null) return resolveExit();
        const timer = setTimeout(() => {
          active.child.kill("SIGKILL");
          resolveExit();
        }, 5000);
        active.child.once("exit", () => {
          clearTimeout(timer);
          resolveExit();
        });
      });
    }
    if (active?.outDir) await rm(active.outDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("accepts one alert over the real SMTP protocol, writes an .eml and an index, and leaks no secret", async () => {
    if (!sink) throw new Error("smtp sink did not start");
    const active = sink;
    const config: SmtpConfig = {
      host: "127.0.0.1",
      port: active.port,
      secure: false,
      requireTls: false,
      allowInsecure: true,
      user: null,
      password: null,
      from: "alerts@netplus.test",
      fromName: "NetPlus",
      timeoutMs: 10_000,
    };
    const transport = new DefaultNotificationTransport(config, 10_000);
    const rendered = renderNotification({
      code: "host.offline",
      severity: "critical",
      occurredAt: new Date("2026-12-05T12:00:00.000Z"),
      org: { id: "org-sink", name: "Sink Organization" },
      title: "میزبان HOST-SINK آفلاین شد",
      summary: "آزمون محلی SMTP؛ هیچ ایمیل واقعی ارسال نمی‌شود.",
      host: { id: "host-sink", name: "HOST-SINK", hostname: "sink.local" },
      detail: { thresholdMinutes: 3, password: "sink-secret-must-not-leak", note: "token=sink-token-must-not-leak" },
      dedupeKey: "host:host-sink",
    });
    await transport.sendEmail({
      to: ["oncall@example.test"],
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    const indexRaw = await readFile(join(sink.outDir, "index.json"), "utf8");
    const index = JSON.parse(indexRaw) as SinkMessage[];
    expect(index).toHaveLength(1);
    expect(index[0]).toMatchObject({ from: "alerts@netplus.test", to: ["oncall@example.test"] });
    expect(index[0]!.sizeBytes).toBeGreaterThan(0);
    expect(index[0]!.file.endsWith(".eml")).toBe(true);
    expect(await readdir(sink.outDir)).toContain(index[0]!.file);

    const eml = await readFile(join(sink.outDir, index[0]!.file), "utf8");
    expect(eml).toContain("From: \"NetPlus\" <alerts@netplus.test>");
    expect(eml).toContain("To: <oncall@example.test>");
    expect(eml).toContain("Content-Transfer-Encoding: base64");
    const subjectRaw = /^Subject:[ \t]*(.+)$/m.exec(eml)?.[1] ?? "";
    const encodedSubject = /=\?UTF-8\?B\?([^?]+)\?=/i.exec(subjectRaw)?.[1];
    const subject = encodedSubject ? Buffer.from(encodedSubject, "base64").toString("utf8") : subjectRaw;
    expect(subject).toContain("HOST-SINK");
    expect(subject).toContain("آفلاین");
    const bodyPart = eml.split("\r\n\r\n")[1] ?? "";
    const body = Buffer.from(bodyPart.replace(/\r\n/g, "").trim(), "base64").toString("utf8");
    expect(body).toContain("host.offline");
    expect(body).toContain("HOST-SINK");
    expect(body).toContain("thresholdMinutes: 3");
    expect(body).not.toContain("sink-secret-must-not-leak");
    expect(body).not.toContain("sink-token-must-not-leak");
    expect(eml).not.toContain("sink-secret-must-not-leak");
    expect(eml).not.toContain("sink-token-must-not-leak");
  });
});
