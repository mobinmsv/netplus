import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

/** Compact Ed25519 token format shared with the control plane. */
export function signCompactToken(payload: Record<string, unknown>, privateKeyPem: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = sign(null, Buffer.from(body, "ascii"), createPrivateKey(privateKeyPem)).toString("base64url");
  return `np1.${body}.${signature}`;
}

export interface VerifiedToken {
  valid: boolean;
  payload: Record<string, unknown>;
  error?: string;
}

export function verifyCompactToken(token: string, publicKeyPem: string, now = Date.now()): VerifiedToken {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "np1") return { valid: false, payload: {}, error: "malformed" };
  const [, body, signature] = parts;
  try {
    const ok = verify(null, Buffer.from(body!, "ascii"), createPublicKey(publicKeyPem), Buffer.from(signature!, "base64url"));
    if (!ok) return { valid: false, payload: {}, error: "bad_signature" };
    const payload = JSON.parse(Buffer.from(body!, "base64url").toString("utf8")) as Record<string, unknown>;
    const exp = Number(payload.exp ?? 0);
    if (!Number.isFinite(exp) || exp <= 0) return { valid: false, payload, error: "missing_expiry" };
    if (now >= exp * 1000) return { valid: false, payload, error: "expired" };
    const nbf = Number(payload.nbf ?? 0);
    if (Number.isFinite(nbf) && nbf > 0 && now < nbf * 1000 - 30_000) return { valid: false, payload, error: "not_yet_valid" };
    return { valid: true, payload };
  } catch {
    return { valid: false, payload: {}, error: "malformed" };
  }
}
