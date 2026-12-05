import { describe, expect, it } from "vitest";
import {
  NOTIFICATION_EVENT_CODES,
  NotificationSettingsUpdateSchema,
  NotificationSettingsSchema,
  classifySessionFailure,
  isExpectedEndReason,
  loadSmtpConfig,
  redactWebhookUrl,
  renderNotification,
  sanitizeDetail,
  sanitizeError,
  validateWebhookUrl,
  type NotificationEvent,
} from "../../apps/api/src/services/notifications.js";

function event(overrides: Partial<NotificationEvent> = {}): NotificationEvent {
  return {
    code: "host.offline",
    severity: "critical",
    occurredAt: new Date("2026-12-05T10:00:00.000Z"),
    org: { id: "org-1", name: "شرکت نمونه" },
    title: "میزبان HOST-01 آفلاین شد",
    summary: "هیچ ضربان تازه‌ای در ۵ دقیقه دریافت نشد.",
    host: { id: "host-1", name: "HOST-01", hostname: "host-01.example" },
    application: { id: "app-1", name: "حساب‌دار" },
    user: { id: "user-1", email: "user@example.test" },
    session: { id: "session-1", status: "failed", reason: "no_visible_window" },
    detail: { thresholdMinutes: 5, lastSeenAt: "2026-12-05T09:55:00.000Z" },
    dedupeKey: "host:host-1",
    ...overrides,
  };
}

describe("notification templates", () => {
  it("renders a stable event code and all org/host/app/user/session context", () => {
    const rendered = renderNotification(event());
    expect(rendered.subject).toContain("NetPlus");
    expect(rendered.subject).toContain("HOST-01");
    expect(rendered.text).toContain("host.offline");
    expect(rendered.text).toContain("شرکت نمونه");
    expect(rendered.text).toContain("HOST-01");
    expect(rendered.text).toContain("host-01.example");
    expect(rendered.text).toContain("حساب‌دار");
    expect(rendered.text).toContain("user@example.test");
    expect(rendered.text).toContain("session-1");
    expect(rendered.payload).toMatchObject({
      source: "netplus",
      event: "host.offline",
      eventCode: "host.offline",
      organization: { id: "org-1", name: "شرکت نمونه" },
      host: { id: "host-1", name: "HOST-01", hostname: "host-01.example" },
    });
  });

  it("escapes HTML in every untrusted value", () => {
    const rendered = renderNotification(
      event({
        org: { id: "org-1", name: '<script>alert("org")</script>' },
        host: { id: "host-1", name: "<img src=x onerror=alert(1)>", hostname: "host.example" },
        detail: { note: '<b onmouseover="x">bold</b>' },
      }),
    );
    expect(rendered.html).not.toContain('<script>alert("org")</script>');
    expect(rendered.html).not.toContain("<img src=x");
    expect(rendered.html).not.toContain('<b onmouseover="x">');
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).toContain("&lt;img");
  });

  it("does not let a secret in audit detail reach email or webhook output", () => {
    const rendered = renderNotification(
      event({
        detail: {
          reason: "login_failed",
          failedCount: 5,
          password: "should-never-appear",
          nested: { apiKey: "also-secret", failedCount: 5 },
          note: "password=should-never-appear token=should-never-appear",
        },
      }),
    );
    expect(rendered.text).not.toContain("should-never-appear");
    expect(rendered.html).not.toContain("should-never-appear");
    expect(JSON.stringify(rendered.payload)).not.toContain("should-never-appear");
    expect(rendered.text).toContain("failedCount");
  });
});

describe("notification redaction", () => {
  it("removes sensitive keys and limits depth/size", () => {
    const sanitized = sanitizeDetail({
      password: "p",
      secret: "s",
      token: "t",
      authorization: "a",
      cookie: "c",
      privateKey: "k",
      credential: "c",
      nested: { api_key: "k", ok: "yes" },
      list: Array.from({ length: 40 }, (_, index) => index),
      long: "x".repeat(2000),
      url: "https://user:pass@example.test/hook?token=abc&ok=1",
    });
    expect(sanitized).not.toHaveProperty("password");
    expect(sanitized).not.toHaveProperty("secret");
    expect(sanitized).not.toHaveProperty("token");
    expect(sanitized).not.toHaveProperty("authorization");
    expect(sanitized).not.toHaveProperty("cookie");
    expect(sanitized).not.toHaveProperty("privateKey");
    expect(sanitized).not.toHaveProperty("credential");
    expect((sanitized.nested as Record<string, unknown>).api_key).toBeUndefined();
    expect((sanitized.nested as Record<string, unknown>).ok).toBe("yes");
    expect((sanitized.list as unknown[]).length).toBeLessThanOrEqual(20);
    expect(String(sanitized.long).length).toBeLessThanOrEqual(500);
    expect(JSON.stringify(sanitized)).not.toContain("user:pass");
    expect(JSON.stringify(sanitized)).not.toContain("token=abc");
  });

  it("strips URLs and credentials from transport errors", () => {
    const message = sanitizeError(
      new Error('SMTP failure: https://user:password@mail.example.test/hook?token=super-secret&password=x.length=999'),
    );
    expect(message).not.toContain("user:password");
    expect(message).not.toContain("super-secret");
    expect(message).not.toContain("password=x");
    expect(message.length).toBeLessThanOrEqual(300 + 32);
  });

  it("never returns the full webhook URL, path or query", () => {
    const redacted = redactWebhookUrl("https://hooks.example.test/services/T000/B000/very-secret-token?token=abc");
    expect(redacted).toBe("https://hooks.example.test/…");
    expect(redacted).not.toContain("very-secret-token");
    expect(redacted).not.toContain("abc");
    expect(redactWebhookUrl("not a url")).toBe("");
  });
});

describe("webhook URL policy", () => {
  it("accepts HTTPS and rejects credentials, fragments and non-HTTP schemes", () => {
    expect(validateWebhookUrl("https://hooks.example.test/netplus", { production: true, allowPrivate: false }).ok).toBe(true);
    expect(validateWebhookUrl("https://user:pass@hooks.example.test/netplus", { production: true, allowPrivate: false }).ok).toBe(false);
    expect(validateWebhookUrl("https://hooks.example.test/netplus#frag", { production: true, allowPrivate: false }).ok).toBe(false);
    expect(validateWebhookUrl("ftp://hooks.example.test/netplus", { production: true, allowPrivate: false }).ok).toBe(false);
  });

  it("allows loopback HTTP only outside production", () => {
    expect(validateWebhookUrl("http://127.0.0.1:9999/hook", { production: false, allowPrivate: false }).ok).toBe(true);
    expect(validateWebhookUrl("http://localhost:9999/hook", { production: false, allowPrivate: false }).ok).toBe(true);
    expect(validateWebhookUrl("http://127.0.0.1:9999/hook", { production: true, allowPrivate: false }).ok).toBe(false);
  });

  it("blocks private and link-local targets in production unless explicitly allowed", () => {
    expect(validateWebhookUrl("https://10.0.0.5/hook", { production: true, allowPrivate: false }).ok).toBe(false);
    expect(validateWebhookUrl("https://192.168.1.5/hook", { production: true, allowPrivate: false }).ok).toBe(false);
    expect(validateWebhookUrl("https://169.254.169.254/latest/meta-data", { production: true, allowPrivate: false }).ok).toBe(false);
    expect(validateWebhookUrl("https://10.0.0.5/hook", { production: true, allowPrivate: true }).ok).toBe(true);
  });
});

describe("session failure classification", () => {
  it("treats normal user/system endings as expected", () => {
    for (const reason of ["user_requested", "admin_requested", "access_revoked", "session_timeout", "idle_timeout", "disconnected_timeout", "window_closed", "agent_shutdown", "process_exit_0"]) {
      expect(isExpectedEndReason(reason)).toBe(true);
      expect(classifySessionFailure({ pid: 42, connectedAt: new Date(), reason })).toBeNull();
    }
  });

  it("classifies a never-running session as a launch failure", () => {
    expect(classifySessionFailure({ pid: null, connectedAt: null, reason: "no_visible_window" })).toBe("session.launch_failed");
    expect(classifySessionFailure({ pid: null, connectedAt: null, reason: "invalid_ticket:bad_signature" })).toBe("session.launch_failed");
  });

  it("classifies a running session that dies as an unexpected end", () => {
    expect(classifySessionFailure({ pid: 4242, connectedAt: new Date(), reason: "process_exit_1" })).toBe("session.ended_unexpectedly");
    expect(classifySessionFailure({ pid: 4242, connectedAt: new Date(), reason: "capture_lost" })).toBe("session.ended_unexpectedly");
  });
});

describe("notification settings schema", () => {
  it("accepts the stored defaults shape", () => {
    const parsed = NotificationSettingsSchema.parse({
      enabled: false,
      emailEnabled: false,
      emailRecipients: [],
      webhookEnabled: false,
      webhookUrl: "",
      offlineThresholdMinutes: 5,
      cooldownMinutes: 15,
    });
    expect(parsed.offlineThresholdMinutes).toBe(5);
  });

  it("rejects invalid recipients, thresholds, cooldown and unknown fields", () => {
    expect(NotificationSettingsUpdateSchema.safeParse({ emailRecipients: ["not-an-email"] }).success).toBe(false);
    expect(NotificationSettingsUpdateSchema.safeParse({ offlineThresholdMinutes: 0 }).success).toBe(false);
    expect(NotificationSettingsUpdateSchema.safeParse({ offlineThresholdMinutes: 1441 }).success).toBe(false);
    expect(NotificationSettingsUpdateSchema.safeParse({ cooldownMinutes: -1 }).success).toBe(false);
    expect(NotificationSettingsUpdateSchema.safeParse({ password: "secret" }).success).toBe(false);
  });

  it("keeps every stable event code available to the monitor", () => {
    expect(NOTIFICATION_EVENT_CODES).toEqual([
      "host.offline",
      "host.reconnected",
      "security.login_lockout",
      "session.launch_failed",
      "session.ended_unexpectedly",
    ]);
  });
});

describe("SMTP configuration", () => {
  it("is disabled when host or sender is missing", () => {
    expect(loadSmtpConfig({})).toBeNull();
    expect(loadSmtpConfig({ NOTIFICATION_SMTP_HOST: "smtp.example.test" })).toBeNull();
    expect(loadSmtpConfig({ NOTIFICATION_SMTP_FROM: "alerts@example.test" })).toBeNull();
  });

  it("reads SMTP settings only from the environment and never invents credentials", () => {
    const config = loadSmtpConfig({
      NOTIFICATION_SMTP_HOST: "smtp.example.test",
      NOTIFICATION_SMTP_PORT: "465",
      NOTIFICATION_SMTP_SECURE: "true",
      NOTIFICATION_SMTP_FROM: "alerts@example.test",
      NOTIFICATION_SMTP_USER: "alerts",
      NOTIFICATION_SMTP_PASSWORD: "env-password",
    });
    expect(config).toMatchObject({
      host: "smtp.example.test",
      port: 465,
      secure: true,
      from: "alerts@example.test",
      user: "alerts",
    });
    expect(config?.password).toBe("env-password");
  });

  it("rejects a username without a password instead of failing at delivery time", () => {
    expect(loadSmtpConfig({
      NOTIFICATION_SMTP_HOST: "smtp.example.test",
      NOTIFICATION_SMTP_FROM: "alerts@example.test",
      NOTIFICATION_SMTP_USER: "alerts",
    })).toBeNull();
  });
});
