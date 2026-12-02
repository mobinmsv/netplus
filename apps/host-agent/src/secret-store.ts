import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

/**
 * Protects the host-agent's Ed25519 private key at rest.
 *
 * Windows: DPAPI (CryptProtectData/CryptUnprotectData, current-user scope) via
 * the koffi FFI that the agent already ships. The ciphertext can only be opened
 * by the same Windows user on the same machine, so copying the JSON file alone
 * does not expose the key.
 *
 * Other platforms (development only): AES-256-GCM with a random key kept in a
 * separate file next to the config. The key file is created with mode 0600. On
 * Windows the AES fallback is only used when DPAPI itself is unavailable.
 *
 * Nothing in this module logs or embeds the plaintext key in an error message.
 */

export const DPAPI_PREFIX = "dpapi:v1:";
export const AES_GCM_PREFIX = "aesgcm:v1:";

const DPAPI_UI_FORBIDDEN = 0x1;
const DPAPI_DESCRIPTION = "NetPlus host-agent private key";

export function isEncryptedSecret(value: string): boolean {
  return value.startsWith(DPAPI_PREFIX) || value.startsWith(AES_GCM_PREFIX);
}

/** Key file for the cross-platform AES-GCM fallback. */
export function fallbackKeyPath(configPath: string): string {
  return `${configPath}.key`;
}

interface DataBlob {
  cbData: number;
  pbData: unknown;
}

interface DpapiApi {
  protect(plaintext: string): Buffer;
  unprotect(ciphertext: Buffer): string;
}

const requireHere = createRequire(import.meta.url);
let dpapiCache: DpapiApi | null | undefined;

function loadDpapi(): DpapiApi | null {
  if (process.platform !== "win32") return null;
  if (dpapiCache !== undefined) return dpapiCache;
  try {
    // Load koffi lazily so tests and non-Windows development never touch a
    // Windows DLL just by importing the agent config module.
    const koffi = requireHere("koffi") as typeof import("koffi");
    const crypt32 = koffi.load("crypt32.dll");
    const kernel32 = koffi.load("kernel32.dll");
    const dataBlob = koffi.struct("NETPLUS_DATA_BLOB", { cbData: "uint32", pbData: "void *" });
    const CryptProtectData = crypt32.func(
      "bool __stdcall CryptProtectData(NETPLUS_DATA_BLOB *pDataIn, const char16_t *szDataDescr, NETPLUS_DATA_BLOB *pOptionalEntropy, void *pvReserved, void *pPromptStruct, uint32 dwFlags, _Out_ NETPLUS_DATA_BLOB *pDataOut)",
    );
    const CryptUnprotectData = crypt32.func(
      "bool __stdcall CryptUnprotectData(NETPLUS_DATA_BLOB *pDataIn, void *ppszDataDescr, NETPLUS_DATA_BLOB *pOptionalEntropy, void *pvReserved, void *pPromptStruct, uint32 dwFlags, _Out_ NETPLUS_DATA_BLOB *pDataOut)",
    );
    const LocalFree = kernel32.func("void * __stdcall LocalFree(void *hMem)");
    void dataBlob;

    const protect = (plaintext: string): Buffer => {
      const input = Buffer.from(plaintext, "utf8");
      if (input.length === 0) throw new Error("refusing to protect an empty secret");
      const output: Partial<DataBlob> = {};
      const ok = CryptProtectData(
        { cbData: input.length, pbData: input },
        DPAPI_DESCRIPTION,
        null,
        null,
        null,
        DPAPI_UI_FORBIDDEN,
        output,
      );
      if (!ok || !output.pbData || !output.cbData) throw new Error("Windows DPAPI encryption failed");
      try {
        return Buffer.from(koffi.decode(output.pbData, "uint8", output.cbData) as number[]);
      } finally {
        LocalFree(output.pbData);
      }
    };

    const unprotect = (ciphertext: Buffer): string => {
      if (ciphertext.length === 0) throw new Error("empty DPAPI payload");
      const output: Partial<DataBlob> = {};
      const ok = CryptUnprotectData(
        { cbData: ciphertext.length, pbData: ciphertext },
        null,
        null,
        null,
        null,
        DPAPI_UI_FORBIDDEN,
        output,
      );
      if (!ok || !output.pbData || !output.cbData) {
        throw new Error("Windows DPAPI decryption failed (wrong Windows user/machine or corrupt data)");
      }
      try {
        return Buffer.from(koffi.decode(output.pbData, "uint8", output.cbData) as number[]).toString("utf8");
      } finally {
        LocalFree(output.pbData);
      }
    };

    dpapiCache = { protect, unprotect };
    return dpapiCache;
  } catch (error) {
    dpapiCache = null;
    console.warn(
      `[secrets] Windows DPAPI is unavailable; using the AES-256-GCM key-file fallback (${(error as Error).message})`,
    );
    return null;
  }
}

function readOrCreateFallbackKey(keyPath: string): Buffer {
  if (existsSync(keyPath)) {
    const encoded = readFileSync(keyPath, "utf8").trim();
    const key = Buffer.from(encoded, "base64url");
    if (key.length !== 32) throw new Error("agent key file is invalid; re-enroll this host");
    return key;
  }
  mkdirSync(dirname(keyPath), { recursive: true });
  const key = randomBytes(32);
  try {
    writeFileSync(keyPath, key.toString("base64url"), { encoding: "utf8", mode: 0o600, flag: "wx" });
    restrictFilePermissionsSync(keyPath);
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return readOrCreateFallbackKey(keyPath);
    throw error;
  }
}

/** Envelope used on disk. Never returns/logs the plaintext. */
export function sealSecret(plaintext: string, keyPath: string): string {
  const dpapi = loadDpapi();
  if (dpapi) return DPAPI_PREFIX + dpapi.protect(plaintext).toString("base64");
  const key = readOrCreateFallbackKey(keyPath);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${AES_GCM_PREFIX}${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${ciphertext.toString("base64url")}`;
}

export function openSecret(value: string, keyPath: string): string {
  if (value.startsWith(DPAPI_PREFIX)) {
    const dpapi = loadDpapi();
    if (!dpapi) {
      throw new Error(
        "this agent config is protected with Windows DPAPI and cannot be opened here; run the agent as the same Windows user on the original machine or re-enroll the host",
      );
    }
    return dpapi.unprotect(Buffer.from(value.slice(DPAPI_PREFIX.length), "base64"));
  }
  if (value.startsWith(AES_GCM_PREFIX)) {
    const [ivPart, tagPart, dataPart] = value.slice(AES_GCM_PREFIX.length).split(".");
    if (!ivPart || !tagPart || !dataPart) throw new Error("agent secret envelope is malformed");
    const key = readOrCreateFallbackKey(keyPath);
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]).toString("utf8");
  }
  return value;
}

/**
 * Best-effort restrictive ACL for a local state/config file. chmod is honored
 * on POSIX. On Windows the inherited ACL is removed and only the current user
 * is granted access. If icacls refuses (e.g. a locked-down account) the caller
 * still benefits from DPAPI-encrypted content; this is not treated as a
 * secret-handling failure.
 */
export function restrictFilePermissionsSync(path: string): void {
  try {
    chmodSync(path, 0o600);
  } catch {
    /* Windows may not honor POSIX mode bits */
  }
  if (process.platform !== "win32") return;
  if (process.env.NETPLUS_SKIP_FILE_ACL === "1") return;
  const user = process.env.USERNAME;
  if (!user) return;
  const principal = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${user}` : user;
  try {
    spawnSync("icacls.exe", [path, "/inheritance:r", "/grant:r", `${principal}:F`], {
      windowsHide: true,
      stdio: "ignore",
      timeout: 4000,
    });
  } catch {
    /* ACL hardening is defense in depth; encryption is the primary control */
  }
}
