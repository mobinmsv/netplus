import type { Db } from "../db/index.js";

/**
 * Revoke durable credentials that would otherwise survive a password reset or
 * suspension: passkeys and unused recovery codes. Trusted-browser revocation is
 * handled by the trusted-device service once migration 017 is applied.
 */
export async function revokeUserSecurityCredentials(db: Db, userId: string): Promise<void> {
  await db.query("DELETE FROM webauthn_credentials WHERE user_id=$1", [userId]);
  await db.query("DELETE FROM mfa_recovery_codes WHERE user_id=$1", [userId]);
}
