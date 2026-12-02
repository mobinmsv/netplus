import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/**
 * One-time file-transfer URL tokens.
 *
 * Format: `nft1.<base64url JSON claims>.<base64url HMAC-SHA256>`.
 *
 * The signing key is derived from SESSION_SECRET with HKDF and a dedicated
 * info label, so file-transfer tokens cannot be confused with session cookies
 * or any other MAC in the product. The token is only half of the one-time
 * guarantee: the API atomically moves the `file_transfers` row out of
 * `pending` when a token is first presented, and every later presentation is
 * rejected. Tokens are bound to transfer id, session id, direction, host id
 * and an absolute expiry. They carry no filename, user identity or content.
 */

const VERSION = "nft1";
const TOKEN_KEY_INFO = "netplus-file-transfer-hmac-v1";

export interface FileTransferTokenClaims {
  v: 1;
  typ: "file";
  tid: string;
  sid: string;
  dir: "upload" | "download";
  host: string;
  exp: number;
}

export type FileTransferTokenError = "malformed" | "bad_signature" | "expired" | "bad_claims";

export type VerifiedFileTransferToken =
  | { valid: true; claims: FileTransferTokenClaims }
  | { valid: false; error: FileTransferTokenError };

function tokenKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "netplus-file-transfer-salt", TOKEN_KEY_INFO, 32));
}

function signBody(secret: string, body: string): string {
  return createHmac("sha256", tokenKey(secret)).update(`${VERSION}.${body}`).digest("base64url");
}

export function signFileTransferToken(
  secret: string,
  claims: Omit<FileTransferTokenClaims, "v" | "typ">,
): string {
  const payload: FileTransferTokenClaims = { v: 1, typ: "file", ...claims };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${VERSION}.${body}.${signBody(secret, body)}`;
}

function isClaims(value: unknown): value is FileTransferTokenClaims {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.v === 1 &&
    record.typ === "file" &&
    typeof record.tid === "string" &&
    record.tid.length > 0 &&
    record.tid.length <= 128 &&
    typeof record.sid === "string" &&
    record.sid.length > 0 &&
    record.sid.length <= 128 &&
    (record.dir === "upload" || record.dir === "download") &&
    typeof record.host === "string" &&
    record.host.length > 0 &&
    record.host.length <= 128 &&
    typeof record.exp === "number" &&
    Number.isFinite(record.exp)
  );
}

export function verifyFileTransferToken(
  secret: string,
  token: string,
  now = Date.now(),
): VerifiedFileTransferToken {
  if (typeof token !== "string" || token.length > 8192) return { valid: false, error: "malformed" };
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return { valid: false, error: "malformed" };
  const [, body, mac] = parts;
  if (!body || !mac) return { valid: false, error: "malformed" };
  let expected: Buffer;
  let received: Buffer;
  try {
    expected = Buffer.from(signBody(secret, body), "base64url");
    received = Buffer.from(mac, "base64url");
  } catch {
    return { valid: false, error: "malformed" };
  }
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return { valid: false, error: "bad_signature" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return { valid: false, error: "malformed" };
  }
  if (!isClaims(parsed)) return { valid: false, error: "bad_claims" };
  if (now >= parsed.exp * 1000) return { valid: false, error: "expired" };
  return { valid: true, claims: parsed };
}
