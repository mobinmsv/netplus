import { describe, expect, it } from "vitest";
import {
  HostWallpaperRequestSchema,
  RemoteAppSyncEntrySchema,
  UserCreateSchema,
  WindowsAccountPayloadSchema,
} from "../../packages/shared/src/index.js";

describe("RDP-first foundation shared contracts", () => {
  it("requires new portal usernames to be valid Windows local usernames", () => {
    const base = {
      email: "ali@example.test",
      displayName: "Ali",
      roleId: "11111111-1111-4111-8111-111111111111",
    };
    expect(UserCreateSchema.safeParse({ ...base, username: "ali.test-1" }).success).toBe(true);
    expect(UserCreateSchema.safeParse({ ...base, username: "a".repeat(21) }).success).toBe(false);
    expect(UserCreateSchema.safeParse({ ...base, username: "bad:user" }).success).toBe(false);
  });

  it("accepts a SID-bound Windows password reset action and rejects invalid payloads", () => {
    const ok = WindowsAccountPayloadSchema.safeParse({
      action: "set-password",
      payload: { sid: "S-1-5-21-1-2-3-1001", password: "StrongPassword!1" },
    });
    expect(ok.success).toBe(true);
    expect(
      WindowsAccountPayloadSchema.safeParse({
        action: "set-password",
        payload: { sid: "not-a-sid", password: "StrongPassword!1" },
      }).success,
    ).toBe(false);
    expect(
      WindowsAccountPayloadSchema.safeParse({
        action: "set-password",
        payload: { sid: "S-1-5-21-1-2-3-1001", password: "short" },
      }).success,
    ).toBe(false);
  });

  it("validates RemoteApp sync entries and wallpaper lookup requests", () => {
    expect(
      RemoteAppSyncEntrySchema.safeParse({
        applicationId: "22222222-2222-4222-8222-222222222222",
        name: "Notepad",
        executablePath: "C:\\Windows\\System32\\notepad.exe",
      }).success,
    ).toBe(true);
    expect(
      RemoteAppSyncEntrySchema.safeParse({
        applicationId: "not-a-uuid",
        name: "Notepad",
        executablePath: "C:\\Windows\\System32\\notepad.exe",
      }).success,
    ).toBe(false);
    expect(
      HostWallpaperRequestSchema.safeParse({ sid: "S-1-5-21-1-2-3-1001", username: "ali" }).success,
    ).toBe(true);
    expect(HostWallpaperRequestSchema.safeParse({ sid: "bad", username: "ali" }).success).toBe(false);
  });
});
