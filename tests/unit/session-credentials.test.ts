import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearSessionCredentials,
  forgetWindowsPassword,
  recallPortalPassword,
  recallWindowsPassword,
  rememberPortalPassword,
  rememberWindowsPassword,
  windowsCredentialKey,
} from "../../apps/web/src/lib/session-credentials.js";

afterEach(() => {
  clearSessionCredentials();
  vi.useRealTimers();
});

describe("in-memory session credentials", () => {
  it("stores portal and Windows passwords only in memory and clears them", () => {
    rememberPortalPassword("user-1", "Portal!Pass2026");
    const key = windowsCredentialKey("LAB", "Administrator");
    rememberWindowsPassword(key, "Other!Pass2026");
    expect(recallPortalPassword("user-1")).toBe("Portal!Pass2026");
    expect(recallWindowsPassword(key)).toBe("Other!Pass2026");
    clearSessionCredentials();
    expect(recallPortalPassword("user-1")).toBeNull();
    expect(recallWindowsPassword(key)).toBeNull();
  });

  it("keys Windows accounts case-insensitively and forgets rejected credentials", () => {
    const key = windowsCredentialKey(" lab ", "Administrator");
    rememberWindowsPassword(key, "Secret!2026");
    expect(recallWindowsPassword(windowsCredentialKey("LAB", "administrator"))).toBe("Secret!2026");
    forgetWindowsPassword("LAB\\ADMINISTRATOR");
    expect(recallWindowsPassword(key)).toBeNull();
  });

  it("expires cached credentials after the tab-session TTL", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-23T10:00:00Z"));
    rememberPortalPassword("user-1", "Portal!Pass2026");
    rememberWindowsPassword("LAB\\admin", "Other!Pass2026");
    vi.advanceTimersByTime(29 * 60 * 1000);
    expect(recallPortalPassword("user-1")).toBe("Portal!Pass2026");
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(recallPortalPassword("user-1")).toBeNull();
    expect(recallWindowsPassword("LAB\\admin")).toBeNull();
  });
});
