import { describe, expect, it } from "vitest";
import {
  isDangerousFileExtension,
  resolveSharedFolderAccess,
  sharedQuotaExceeded,
  validateSharedFolderName,
} from "@netplus/shared";

const base = {
  userId: "user-1",
  groupIds: [] as string[],
  ownerId: "owner-1",
  visibility: "restricted" as const,
  grants: [] as { principalType: "user" | "group"; principalId: string; role: "read" | "write" }[],
  canManage: false,
};

describe("shared-folder access policy", () => {
  it("gives the owner and files.manage administrators write access", () => {
    expect(resolveSharedFolderAccess({ ...base, userId: "owner-1" })).toBe("write");
    expect(resolveSharedFolderAccess({ ...base, canManage: true })).toBe("write");
  });

  it("lets any same-org user read an org-visible folder", () => {
    expect(resolveSharedFolderAccess({ ...base, userId: "other", visibility: "org" })).toBe("read");
  });

  it("hides a restricted folder without a direct or group grant", () => {
    expect(resolveSharedFolderAccess({ ...base, userId: "other" })).toBe("none");
    expect(resolveSharedFolderAccess({ ...base, userId: "other", groupIds: ["group-x"] })).toBe("none");
  });

  it("honours direct and group grants and lets write win", () => {
    const grants = [
      { principalType: "user" as const, principalId: "direct", role: "read" as const },
      { principalType: "group" as const, principalId: "group-w", role: "write" as const },
    ];
    expect(resolveSharedFolderAccess({ ...base, userId: "direct", grants })).toBe("read");
    expect(resolveSharedFolderAccess({ ...base, userId: "member", groupIds: ["group-w"], grants })).toBe("write");
    expect(resolveSharedFolderAccess({ ...base, userId: "member", groupIds: ["group-x"], grants })).toBe("none");
  });
});

describe("shared-folder name validation", () => {
  it("accepts ordinary folder names including Persian", () => {
    expect(validateSharedFolderName("گزارش‌های تیم")).toEqual({ ok: true, name: "گزارش‌های تیم" });
    expect(validateSharedFolderName("Q4 Reports")).toEqual({ ok: true, name: "Q4 Reports" });
  });

  it("rejects traversal, separators, reserved names, bidi controls and overlong input", () => {
    for (const name of ["../x", "a/b", "a\\b", "..", "CON", "con.txt", "invoice\u202Efdp.exe", "", " x", "x ".repeat(45)]) {
      expect(validateSharedFolderName(name).ok, JSON.stringify(name)).toBe(false);
    }
  });
});

describe("shared-folder quota logic", () => {
  it("rejects only when the incoming bytes exceed the remaining quota", () => {
    expect(sharedQuotaExceeded(0, 1024, 1024)).toBe(false);
    expect(sharedQuotaExceeded(1024, 1024, 1024)).toBe(true);
    expect(sharedQuotaExceeded(500, 1024, 1024)).toBe(true);
    expect(sharedQuotaExceeded(500, -10, 1024)).toBe(false);
  });
});

describe("shared-folder dangerous extensions", () => {
  it("denies executable and script types case-insensitively, including double extensions", () => {
    for (const name of ["setup.exe", "SETUP.EXE", "run.ps1", "script.vbs", "report.pdf.exe", "lib.dll", "conf.cmd"]) {
      expect(isDangerousFileExtension(name), name).toBe(true);
    }
    for (const name of ["report.pdf", "notes.txt", "image.PNG", "report.exe.txt", "archive.zip"]) {
      expect(isDangerousFileExtension(name), name).toBe(false);
    }
  });
});
