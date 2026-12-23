import type { TestServer } from "./server.js";

/**
 * Test setup only: mark the listed user's live sessions as having completed a
 * step-up. Tests that exercise a credential operation unrelated to F-020 use
 * this so they do not each repeat the reauth ceremony. The F-020 behavior is
 * covered by tests/integration/step-up.test.ts.
 */
export async function forceRecentAuth(server: TestServer, userId: string): Promise<void> {
  await server.db.query(
    "UPDATE auth_sessions SET reauth_at=now() WHERE user_id=$1 AND revoked_at IS NULL",
    [userId],
  );
}

export async function forceRecentAuthByEmail(server: TestServer, email: string): Promise<void> {
  await server.db.query(
    `UPDATE auth_sessions s SET reauth_at=now()
       FROM users u
      WHERE s.user_id=u.id AND s.revoked_at IS NULL AND lower(u.username)=lower(split_part($1, '@', 1))`,
    [email],
  );
}
