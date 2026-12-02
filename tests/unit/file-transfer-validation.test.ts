import { describe, expect, it } from "vitest";
import {
  isAllowedFileExtension,
  validateRequestedHostPath,
  validateTransferFilename,
} from "@netplus/shared";

describe("shared file-transfer validation", () => {
  it("accepts ordinary basenames and rejects traversal, separators, ADS and reserved names", () => {
    expect(validateTransferFilename("report-2026.txt")).toEqual({ ok: true, filename: "report-2026.txt" });
    expect(validateTransferFilename("گزارش.txt")).toEqual({ ok: true, filename: "گزارش.txt" });

    for (const name of [
      "..",
      ".",
      "../secret.txt",
      "..\\secret.txt",
      "C:\\Windows\\win.ini",
      "folder/file.txt",
      "name.txt:stream",
      "CON",
      "con.txt",
      "LPT1.log",
      "trailing.",
      "trailing ",
      "",
      "bad\u0000name.txt",
      "invoice\u202Efdp.exe",
    ]) {
      expect(validateTransferFilename(name).ok, JSON.stringify(name)).toBe(false);
    }
    expect(validateTransferFilename("a..b.txt")).toEqual({ ok: true, filename: "a..b.txt" });
  });

  it("checks the final extension case-insensitively and treats an empty list as unrestricted", () => {
    expect(isAllowedFileExtension("report.PDF", [".pdf", "docx"])).toBe(true);
    expect(isAllowedFileExtension("report.pdf.exe", [".pdf"])).toBe(false);
    expect(isAllowedFileExtension("report", [".pdf"])).toBe(false);
    expect(isAllowedFileExtension("report.exe", [])).toBe(true);
  });

  it("requires an absolute host path without traversal, ADS or trailing separators", () => {
    expect(validateRequestedHostPath("C:\\Data\\report.txt")).toEqual({ ok: true, path: "C:\\Data\\report.txt" });
    expect(validateRequestedHostPath("\\\\server\\share\\report.txt").ok).toBe(true);
    expect(validateRequestedHostPath("/var/data/report.txt").ok).toBe(true);

    expect(validateRequestedHostPath("report.txt")).toMatchObject({ ok: false, code: "FILE_PATH_INVALID" });
    expect(validateRequestedHostPath("C:\\Data\\..\\Windows\\win.ini")).toMatchObject({
      ok: false,
      code: "FILE_PATH_TRAVERSAL",
    });
    expect(validateRequestedHostPath("C:\\Data\\report.txt:stream")).toMatchObject({
      ok: false,
      code: "FILE_PATH_INVALID",
    });
    expect(validateRequestedHostPath("C:\\Data\\")).toMatchObject({ ok: false, code: "FILE_PATH_INVALID" });
    expect(validateRequestedHostPath("\\\\?\\C:\\Data\\report.txt")).toMatchObject({
      ok: false,
      code: "FILE_PATH_INVALID",
    });
    expect(validateRequestedHostPath("C:\\Data\\CON")).toMatchObject({ ok: false, code: "FILE_PATH_INVALID" });
    expect(validateRequestedHostPath("C:\\Data\\report. ")).toMatchObject({ ok: false, code: "FILE_PATH_INVALID" });
  });
});
