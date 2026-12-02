import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  scrypt as scryptCallback,
  sign,
  timingSafeEqual,
  verify,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * chmod(0600) is a no-op on Windows. Restrict the key directory with an
 * explicit ACL so inherited "Authenticated Users" access cannot read the
 * control-plane signing key. Best-effort: a failed icacls must not prevent
 * startup, but the limitation is reported by the security audit.
 */
async function restrictWindowsAcl(path: string): Promise<void> {
  if (process.platform !== "win32") return;
  const user = process.env.USERNAME;
  if (!user) return;
  await execFileAsync(
    "icacls",
    [path, "/inheritance:r", "/grant:r", `${user}:F`, "*S-1-5-32-544:F"],
    { windowsHide: true },
  ).catch(() => undefined);
}


export const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 } as const;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function constantTimeStringEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function scryptAsync(password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem?: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: SCRYPT_MAXMEM });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

/** True when a stored hash predates the current scrypt cost and should be upgraded. */
export function passwordHashNeedsRehash(stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return true;
  const N = Number(parts[1]);
  return !Number.isInteger(N) || N < SCRYPT.N;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4] ?? "", "base64url");
  const expected = Buffer.from(parts[5] ?? "", "base64url");
  if (
    !Number.isInteger(N) || N < 16384 || N > 1_048_576 ||
    !Number.isInteger(r) || r < 1 || r > 32 ||
    !Number.isInteger(p) || p < 1 || p > 16 ||
    salt.length === 0 || expected.length < 16 || expected.length > 128
  ) return false;
  const derived = await scryptAsync(password, salt, expected.length, { N, r, p, maxmem: SCRYPT_MAXMEM });
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/** Lowercase base64url without padding; canonical for compact signed tokens. */
function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function signCompactToken(payload: Record<string, unknown>, privateKeyPem: string): string {
  const body = b64urlJson(payload);
  const key = createPrivateKey(privateKeyPem);
  const signature = sign(null, Buffer.from(body, "ascii"), key).toString("base64url");
  return `np1.${body}.${signature}`;
}

export interface VerifiedToken {
  payload: Record<string, unknown>;
  valid: boolean;
  error?: "malformed" | "bad_signature" | "expired" | "not_yet_valid";
}

export function verifyCompactToken(token: string, publicKeyPem: string, now = Date.now()): VerifiedToken {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "np1") return { payload: {}, valid: false, error: "malformed" };
  const [, body, signature] = parts;
  try {
    const key = createPublicKey(publicKeyPem);
    const ok = verify(null, Buffer.from(body!, "ascii"), key, Buffer.from(signature!, "base64url"));
    if (!ok) return { payload: {}, valid: false, error: "bad_signature" };
    const payload = JSON.parse(Buffer.from(body!, "base64url").toString("utf8")) as Record<string, unknown>;
    const exp = Number(payload.exp ?? 0);
    const nbf = Number(payload.nbf ?? 0);
    if (Number.isFinite(exp) && exp > 0 && now >= exp * 1000) return { payload, valid: false, error: "expired" };
    if (Number.isFinite(nbf) && nbf > 0 && now < nbf * 1000) return { payload, valid: false, error: "not_yet_valid" };
    return { payload, valid: true };
  } catch {
    return { payload: {}, valid: false, error: "malformed" };
  }
}

export interface ControlKeys {
  privateKeyPem: string;
  publicKeyPem: string;
}

/** Loads or creates the control-plane Ed25519 signing key. */
export async function loadOrCreateControlKeys(keyDir: string): Promise<ControlKeys> {
  await mkdir(keyDir, { recursive: true });
  await restrictWindowsAcl(keyDir);
  const privPath = join(keyDir, "control-ed25519-private.pem");
  const pubPath = join(keyDir, "control-ed25519-public.pem");
  try {
    const [privateKeyPem, publicKeyPem] = await Promise.all([readFile(privPath, "utf8"), readFile(pubPath, "utf8")]);
    return { privateKeyPem, publicKeyPem };
  } catch {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    await writeFile(privPath, privateKeyPem, { encoding: "utf8", mode: 0o600 });
    await writeFile(pubPath, publicKeyPem, { encoding: "utf8", mode: 0o644 });
    await chmod(privPath, 0o600).catch(() => undefined);
    await restrictWindowsAcl(keyDir);
    return { privateKeyPem, publicKeyPem };
  }
}

export async function generateAgentKeyPair(): Promise<ControlKeys> {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

function encryptionKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "netplus-secret-salt", "netplus-aes-256-gcm-v1", 32));
}

export function encryptSecret(plaintext: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptSecret(value: string, secret: string): string {
  const [version, ivB64, tagB64, dataB64] = value.split(".");
  if (version !== "v1" || !ivB64 || !tagB64 || !dataB64) throw new Error("Unsupported encrypted value");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(secret), Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
}

/** Human-independent masked one-time display for generated credentials. */
export function generateTemporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const bytes = randomBytes(24);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  // Guarantee the policy classes even in the unlikely all-one-class case.
  return `Np9!${out}`;
}
