import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  filterClipboardFilesForDownload,
  normalizeClipboardFilePaths,
  parseClipboardFileListOutput,
  resolveClipboardPasteFiles,
} from "../../apps/host-agent/src/clipboard-files.js";

describe("host-agent clipboard file-list normalization", () => {
  it("accepts only absolute document paths, deduplicates and bounds the list", () => {
    expect(normalizeClipboardFilePaths(["C:\\Data\\a.txt", "C:\\Data\\a.txt", "/var/tmp/b.pdf"])).toEqual([
      "C:\\Data\\a.txt",
      "/var/tmp/b.pdf",
    ]);
    for (const value of ["relative.txt", "../escape.txt", "C:\\Data\\..\\Windows\\win.ini", "\\\\?\\C:\\x.txt", "C:\\x.txt:ads", "", 42]) {
      expect(normalizeClipboardFilePaths([value]), JSON.stringify(value)).toEqual([]);
    }
    const many = Array.from({ length: 25 }, (_, index) => `C:\\Data\\file-${index}.txt`);
    expect(normalizeClipboardFilePaths(many)).toHaveLength(20);
  });

  it("parses the PowerShell JSON payload without throwing on garbage", () => {
    expect(parseClipboardFileListOutput('["C:\\\\Data\\\\a.txt"]')).toEqual(["C:\\Data\\a.txt"]);
    expect(parseClipboardFileListOutput('"C:\\\\Data\\\\a.txt"')).toEqual(["C:\\Data\\a.txt"]);
    expect(parseClipboardFileListOutput("[]")).toEqual([]);
    expect(parseClipboardFileListOutput("not json")).toEqual([]);
    expect(parseClipboardFileListOutput("null")).toEqual([]);
  });
});

describe("host-agent clipboard path confinement", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "netplus-clipboard-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("accepts regular files inside the session transfer directory only", async () => {
    const sessionDirectory = join(root, "session-1");
    await mkdir(sessionDirectory, { recursive: true });
    const inside = join(sessionDirectory, "note.txt");
    await writeFile(inside, "hello clipboard");

    const files = await resolveClipboardPasteFiles({
      root,
      sessionId: "session-1",
      paths: [inside],
      allowedExtensions: [".txt"],
      maxBytes: 1024,
    });
    expect(files).toEqual([expect.objectContaining({ name: "note.txt", sizeBytes: 15 })]);

    const outside = join(root, "outside.txt");
    await writeFile(outside, "outside");
    await expect(
      resolveClipboardPasteFiles({
        root,
        sessionId: "session-1",
        paths: [outside],
        allowedExtensions: [".txt"],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "FILE_PATH_DENIED" });

    const sibling = `${sessionDirectory}-sibling`;
    await mkdir(sibling, { recursive: true });
    const siblingFile = join(sibling, "note.txt");
    await writeFile(siblingFile, "sibling");
    await expect(
      resolveClipboardPasteFiles({
        root,
        sessionId: "session-1",
        paths: [siblingFile],
        allowedExtensions: [".txt"],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "FILE_PATH_DENIED" });
  });

  it("enforces extension, size, duplicates, count and missing files before setting the clipboard", async () => {
    const sessionDirectory = join(root, "session-2");
    await mkdir(sessionDirectory, { recursive: true });
    const textFile = join(sessionDirectory, "note.txt");
    const exeFile = join(sessionDirectory, "payload.exe");
    const largeFile = join(sessionDirectory, "large.txt");
    await writeFile(textFile, "ok");
    await writeFile(exeFile, "no");
    await writeFile(largeFile, Buffer.alloc(64));

    await expect(
      resolveClipboardPasteFiles({
        root,
        sessionId: "session-2",
        paths: [textFile, textFile],
        allowedExtensions: [],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "CLIPBOARD_FILES_INVALID" });

    await expect(
      resolveClipboardPasteFiles({
        root,
        sessionId: "session-2",
        paths: [exeFile],
        allowedExtensions: [".txt"],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "FILE_EXTENSION_DENIED" });

    await expect(
      resolveClipboardPasteFiles({
        root,
        sessionId: "session-2",
        paths: [largeFile],
        allowedExtensions: [".txt"],
        maxBytes: 8,
      }),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });

    const many = Array.from({ length: 21 }, (_, index) => join(sessionDirectory, `file-${index}.txt`));
    await expect(
      resolveClipboardPasteFiles({
        root,
        sessionId: "session-2",
        paths: many,
        allowedExtensions: [],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "CLIPBOARD_FILES_INVALID" });

    await expect(
      resolveClipboardPasteFiles({
        root,
        sessionId: "session-2",
        paths: [join(sessionDirectory, "missing.txt")],
        allowedExtensions: [],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
  });

  it("rejects a symlink even when its target is inside the session directory", async () => {
    const sessionDirectory = join(root, "session-3");
    await mkdir(sessionDirectory, { recursive: true });
    const target = join(sessionDirectory, "target.txt");
    const link = join(sessionDirectory, "link.txt");
    await writeFile(target, "target");
    try {
      await symlink(target, link, "file");
    } catch {
      return; // Symlink creation is privilege-gated on some Windows hosts.
    }
    await expect(
      resolveClipboardPasteFiles({
        root,
        sessionId: "session-3",
        paths: [link],
        allowedExtensions: [],
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: "FILE_TARGET_SYMLINK" });
  });

  it("filters remote clipboard files to policy-allowed download roots", async () => {
    const allowed = join(root, "allowed");
    const outside = join(root, "outside");
    await mkdir(allowed, { recursive: true });
    await mkdir(outside, { recursive: true });
    const allowedFile = join(allowed, "report.txt");
    const deniedFile = join(outside, "secret.txt");
    await writeFile(allowedFile, "report");
    await writeFile(deniedFile, "secret");

    const files = await filterClipboardFilesForDownload({
      paths: [allowedFile, deniedFile],
      allowedDirectories: [allowed],
      sessionDirectory: null,
      allowedExtensions: [".txt"],
    });
    expect(files.map((file) => file.name)).toEqual(["report.txt"]);

    const wrongExtension = join(allowed, "payload.exe");
    await writeFile(wrongExtension, "no");
    expect(
      (
        await filterClipboardFilesForDownload({
          paths: [wrongExtension],
          allowedDirectories: [allowed],
          sessionDirectory: null,
          allowedExtensions: [".txt"],
        })
      ).length,
    ).toBe(0);

    expect(
      (
        await filterClipboardFilesForDownload({
          paths: [allowedFile],
          allowedDirectories: [],
          sessionDirectory: null,
          allowedExtensions: [],
        })
      ).length,
    ).toBe(0);
  });
});
