import { afterEach, describe, expect, it } from "vitest";
import * as net from "node:net";
import { sendSmtpMail, type SmtpConfig } from "../../apps/api/src/services/smtp.js";

interface FakeSmtp {
  port: number;
  messages: string[];
  close: () => Promise<void>;
}

async function startFakeSmtp(options: { advertiseStartTls?: boolean } = {}): Promise<FakeSmtp> {
  const messages: string[] = [];
  const server = net.createServer((socket) => {
    let buffer = "";
    let inData = false;
    let data = "";
    socket.setEncoding("utf8");
    socket.write("220 fake.example ESMTP\r\n");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let index = buffer.indexOf("\r\n");
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            messages.push(data);
            data = "";
            socket.write("250 2.0.0 queued\r\n");
          } else {
            data += `${line}\r\n`;
          }
        } else if (/^EHLO /i.test(line)) {
          socket.write(
            options.advertiseStartTls
              ? "250-fake.example\r\n250-AUTH PLAIN LOGIN\r\n250 STARTTLS\r\n"
              : "250-fake.example\r\n250-SIZE 102400\r\n250 8BITMIME\r\n",
          );
        } else if (/^MAIL FROM:/i.test(line) || /^RCPT TO:/i.test(line)) {
          socket.write("250 2.1.0 ok\r\n");
        } else if (/^DATA$/i.test(line)) {
          inData = true;
          socket.write("354 end with <CRLF>.<CRLF>\r\n");
        } else if (/^QUIT$/i.test(line)) {
          socket.write("221 bye\r\n");
          socket.end();
        } else {
          socket.write("250 ok\r\n");
        }
        index = buffer.indexOf("\r\n");
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fake SMTP did not expose a port");
  return {
    port: address.port,
    messages,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function config(port: number, overrides: Partial<SmtpConfig> = {}): SmtpConfig {
  return {
    host: "127.0.0.1",
    port,
    secure: false,
    requireTls: false,
    allowInsecure: true,
    user: null,
    password: null,
    from: "alerts@example.test",
    fromName: "NetPlus",
    timeoutMs: 5000,
    ...overrides,
  };
}

describe("SMTP submission client", () => {
  let fake: FakeSmtp | null = null;

  afterEach(async () => {
    await fake?.close();
    fake = null;
  });

  it("performs EHLO/MAIL/RCPT/DATA and sends a UTF-8 base64 body", async () => {
    fake = await startFakeSmtp();
    await sendSmtpMail(config(fake.port), {
      to: ["oncall@example.test", "noc@example.test"],
      subject: "هشدار میزبان آفلاین",
      text: "میزبان HOST-01 آفلاین شد.\nکد رخداد: host.offline",
    });
    expect(fake.messages).toHaveLength(1);
    const raw = fake.messages[0]!;
    expect(raw).toContain("From: \"NetPlus\" <alerts@example.test>");
    expect(raw).toContain("To: <oncall@example.test>, <noc@example.test>");
    expect(raw).toContain("Subject: =?UTF-8?B?");
    expect(raw).toContain("Content-Transfer-Encoding: base64");
    const body = raw.split("\r\n\r\n")[1]!.replace(/\r\n/g, "");
    expect(Buffer.from(body, "base64").toString("utf8")).toContain("میزبان HOST-01 آفلاین شد");
    expect(Buffer.from(body, "base64").toString("utf8")).toContain("host.offline");
  });

  it("rejects header injection in a recipient before opening a connection", async () => {
    await expect(
      sendSmtpMail(config(9), {
        to: ["evil@example.test\r\nBcc: victim@example.test"],
        subject: "test",
        text: "test",
      }),
    ).rejects.toThrow(/invalid recipient/);
  });

  it("refuses authenticated plaintext when the server does not advertise STARTTLS", async () => {
    fake = await startFakeSmtp();
    await expect(
      sendSmtpMail(config(fake.port, { user: "alerts", password: "secret", allowInsecure: false }), {
        to: ["oncall@example.test"],
        subject: "test",
        text: "test",
      }),
    ).rejects.toThrow(/STARTTLS/);
    expect(fake.messages).toHaveLength(0);
  });
});
