import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, open, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HOST_FOLDER_READ_MAX_BYTES,
  isPathInsideRoot,
  validateHostFolderRelativePath,
  validateHostFolderRootPath,
} from "@netplus/shared";
import {
  canonicalizeHostFolderRoot,
  listHostFolderEntries,
  readHostFolderFile,
  resolveHostFolderTarget,
  type HostFolderGrantRow,
} from "../../apps/api/src/services/host-folders.js";
import { listHostDirectories } from "../../apps/host-agent/src/host-folders.js";

function grantFor(rootPath: string): HostFolderGrantRow {
  return {
    id: randomUUID(),
    org_id: randomUUID(),
    user_id: randomUUID(),
    label: "unit",
    root_path: rootPath,
    access: "read",
    created_by: null,
    created_at: new Date(),
    revoked_at: null,
  };
}

async function streamBytes(stream: import("node:fs").ReadStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function resultCode(result: { ok: boolean }): string | undefined {
  return (result as { code?: string }).code;
}

describe("host folder path validation", () => {
  it("accepts drive-letter absolute Windows paths only", () => {
    expect(validateHostFolderRootPath("C:\\Data")).toEqual({ ok: true, path: "C:\\Data" });
    expect(validateHostFolderRootPath("d:/Temp/Files").ok).toBe(true);
    expect(validateHostFolderRootPath("C:\\").ok).toBe(true);
    expect(resultCode(validateHostFolderRootPath("\\\\server\\share"))).toBe("HOST_ROOT_NOT_ABSOLUTE");
    expect(resultCode(validateHostFolderRootPath("relative\\path"))).toBe("HOST_ROOT_NOT_ABSOLUTE");
    expect(resultCode(validateHostFolderRootPath("C:relative"))).toBe("HOST_ROOT_NOT_ABSOLUTE");
    expect(resultCode(validateHostFolderRootPath(" C:\\Data"))).toBe("HOST_ROOT_INVALID");
    expect(resultCode(validateHostFolderRootPath("C:\\a\\..\\b"))).toBe("HOST_ROOT_INVALID");
    expect(resultCode(validateHostFolderRootPath("C:\\a\\con"))).toBe("HOST_ROOT_INVALID");
  });

  it("accepts only plain relative segments beneath the root", () => {
    expect(validateHostFolderRelativePath(undefined)).toEqual({ ok: true, path: "", segments: [] });
    expect(validateHostFolderRelativePath("")).toEqual({ ok: true, path: "", segments: [] });
    expect(validateHostFolderRelativePath("sub/file.txt")).toEqual({
      ok: true,
      path: "sub/file.txt",
      segments: ["sub", "file.txt"],
    });
    expect(resultCode(validateHostFolderRelativePath(".."))).toBe("HOST_PATH_ESCAPE");
    expect(resultCode(validateHostFolderRelativePath("a/../../x"))).toBe("HOST_PATH_ESCAPE");
    expect(resultCode(validateHostFolderRelativePath("a/."))).toBe("HOST_PATH_ESCAPE");
    expect(resultCode(validateHostFolderRelativePath("/etc/passwd"))).toBe("HOST_PATH_ESCAPE");
    expect(resultCode(validateHostFolderRelativePath("C:/Windows"))).toBe("HOST_PATH_ESCAPE");
    expect(resultCode(validateHostFolderRelativePath("a\\b"))).toBe("HOST_PATH_INVALID");
    expect(resultCode(validateHostFolderRelativePath("a//b"))).toBe("HOST_PATH_INVALID");
    expect(resultCode(validateHostFolderRelativePath("con.txt"))).toBe("HOST_PATH_INVALID");
    expect(resultCode(validateHostFolderRelativePath("name."))).toBe("HOST_PATH_INVALID");
    expect(resultCode(validateHostFolderRelativePath(42))).toBe("HOST_PATH_INVALID");
  });

  it("compares containment by whole segment, case-insensitively", () => {
    expect(isPathInsideRoot("C:\\Data", "C:\\Data\\a")).toBe(true);
    expect(isPathInsideRoot("C:\\Data", "c:/data/A")).toBe(true);
    expect(isPathInsideRoot("C:\\Data", "C:\\Data\\")).toBe(true);
    expect(isPathInsideRoot("C:\\Data", "C:\\database")).toBe(false);
    expect(isPathInsideRoot("C:\\", "C:\\Windows")).toBe(true);
    expect(isPathInsideRoot("C:\\Data", "D:\\Data\\a")).toBe(false);
  });
});

describe("host folder filesystem guard", () => {
  let base: string;
  let root: string;
  let outside: string;
  let grant: HostFolderGrantRow;

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), "netplus-host-folders-unit-"));
    root = join(base, "grant-root");
    outside = join(base, "outside");
    await mkdir(join(root, "sub"), { recursive: true });
    await mkdir(outside, { recursive: true });
    await writeFile(join(root, "hello.txt"), "hello host folder\n");
    await writeFile(join(root, "sub", "nested.txt"), "nested\n");
    await writeFile(join(outside, "secret.txt"), "outside secret\n");
    await symlink(outside, join(root, "escape"), process.platform === "win32" ? "junction" : "dir");
    grant = grantFor(await realpath(root));
  });

  afterAll(async () => {
    await rm(base, { recursive: true, force: true }).catch(() => undefined);
  });

  it("lists only real files and directories inside the root", async () => {
    const listing = await listHostFolderEntries(grant, "");
    expect(listing.path).toBe("");
    expect(listing.truncated).toBe(false);
    expect(listing.entries.map((entry) => entry.name).sort()).toEqual(["hello.txt", "sub"]);
    expect(listing.entries.find((entry) => entry.name === "escape")).toBeUndefined();
    const nested = await listHostFolderEntries(grant, "sub");
    expect(nested.entries.map((entry) => entry.name)).toEqual(["nested.txt"]);
  });

  it("rejects traversal and junction escapes", async () => {
    await expect(listHostFolderEntries(grant, "..")).rejects.toMatchObject({ code: "HOST_PATH_ESCAPE" });
    await expect(listHostFolderEntries(grant, "sub/../../outside")).rejects.toMatchObject({ code: "HOST_PATH_ESCAPE" });
    await expect(resolveHostFolderTarget(grant, "escape")).rejects.toMatchObject({ code: "HOST_PATH_ESCAPE" });
    await expect(resolveHostFolderTarget(grant, "escape/secret.txt")).rejects.toMatchObject({ code: "HOST_PATH_ESCAPE" });
    await expect(readHostFolderFile(grant, "escape/secret.txt")).rejects.toMatchObject({ code: "HOST_PATH_ESCAPE" });
  });

  it("reads a small allowed file and refuses one above the cap", async () => {
    const file = await readHostFolderFile(grant, "hello.txt");
    expect(file.name).toBe("hello.txt");
    expect(file.size).toBe("hello host folder\n".length);
    expect((await streamBytes(file.stream)).toString()).toBe("hello host folder\n");

    const bigPath = join(root, "big.bin");
    const handle = await open(bigPath, "w");
    await handle.truncate(HOST_FOLDER_READ_MAX_BYTES + 1);
    await handle.close();
    await expect(readHostFolderFile(grant, "big.bin")).rejects.toMatchObject({ code: "HOST_FOLDER_FILE_TOO_LARGE" });
  });

  it("fails closed if the granted root itself is replaced by a junction", async () => {
    const replaceBase = await mkdtemp(join(tmpdir(), "netplus-host-folders-replaced-"));
    const replaceRoot = join(replaceBase, "root");
    const elsewhere = join(replaceBase, "elsewhere");
    await mkdir(replaceRoot);
    await mkdir(elsewhere);
    await writeFile(join(elsewhere, "secret.txt"), "secret\n");
    const replacedGrant = grantFor(await realpath(replaceRoot));
    await rename(replaceRoot, join(replaceBase, "root-moved"));
    await symlink(elsewhere, replaceRoot, process.platform === "win32" ? "junction" : "dir");
    try {
      await expect(listHostFolderEntries(replacedGrant, "")).rejects.toMatchObject({
        code: "HOST_FOLDER_UNAVAILABLE",
      });
    } finally {
      await rm(replaceBase, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("refuses a missing or non-directory root at grant time", async () => {
    await expect(canonicalizeHostFolderRoot(join(base, "nope"))).rejects.toMatchObject({ statusCode: 400 });
    await expect(canonicalizeHostFolderRoot(join(root, "hello.txt"))).rejects.toMatchObject({ statusCode: 400 });
    await expect(canonicalizeHostFolderRoot("\\\\server\\share")).rejects.toMatchObject({
      code: "HOST_ROOT_NOT_ABSOLUTE",
    });
  });
});

describe("host folder picker listing", () => {
  it("lists only real directories with parent navigation and no traversal", async () => {
    const base = await mkdtemp(join(tmpdir(), "netplus-host-picker-"));
    const root = join(base, "picker-root");
    await mkdir(join(root, "beta"), { recursive: true });
    await mkdir(join(root, "Alpha"), { recursive: true });
    await writeFile(join(root, "note.txt"), "file\n");
    await symlink(base, join(root, "escape"), process.platform === "win32" ? "junction" : "dir");
    try {
      const listing = await listHostDirectories(root);
      expect(listing.path).toBe(await realpath(root));
      expect(listing.parent).toBe(await realpath(base));
      expect(listing.entries.map((entry) => entry.name).sort()).toEqual(["Alpha", "beta"]);
      expect(listing.truncated).toBe(false);
      await expect(listHostDirectories(join(root, "missing"))).rejects.toThrow("HOST_FOLDER_MISSING");
      await expect(listHostDirectories("relative")).rejects.toThrow("HOST_FOLDER_PATH_INVALID");
      await expect(listHostDirectories(join(root, "note.txt"))).rejects.toThrow("HOST_FOLDER_NOT_DIRECTORY");
    } finally {
      await rm(base, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
