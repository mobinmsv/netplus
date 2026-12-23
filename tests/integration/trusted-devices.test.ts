import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../../apps/api/src/lib/crypto.js";
import { totpCode } from "../../apps/api/src/lib/totp.js";
import { issueSessionForUser } from "../../apps/api/src/auth/service.js";
import { createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient, type ApiResult } from "../helpers/http.js";
import { SoftDeviceKey } from "../helpers/soft-device.js";
import { SoftAuthenticator } from "../helpers/soft-authenticator.js";
import { forceRecentAuth } from "../helpers/auth.js";

const PASSWORD = "Device!Pass2026";
const DEVICE_LIMIT = 10;

interface StepUp {
  stepUp: "device";
  challengeId: string;
  challenge: string;
  expiresAt: string;
  userId: string;
}

interface EnrolledDevice {
  key: SoftDeviceKey;
  deviceId: string;
}

describe("SEC-005 trusted browser devices", () => {
  let server: TestServer;
  let admin: TestClient;
  let userRoleId: string;

  beforeAll(async () => {
    // secureCookies must be on for the feature; production enables it by
    // default, tests opt in explicitly.
    server = await createTestServer({ COOKIE_SECURE: "true" });
    admin = new TestClient(server.baseUrl);
    const login = await admin.login(server.adminUsername, server.adminPassword);
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  async function enablePolicy(trustDays = 30): Promise<void> {
    const result = await admin.put("/api/v1/admin/security/trusted-devices/policy", {
      mode: "optional",
      trustDays,
    });
    expect(result.status, JSON.stringify(result.data)).toBe(200);
  }

  async function disablePolicy(): Promise<void> {
    const result = await admin.put("/api/v1/admin/security/trusted-devices/policy", {
      mode: "off",
      trustDays: 30,
    });
    expect(result.status, JSON.stringify(result.data)).toBe(200);
  }

  async function nextTotp(userId: string, secret: string): Promise<string> {
    // Test setup only: clear the replay marker so rapid successive test logins
    // can use the current window. The server-side replay guard is exercised by
    // the dedicated replay tests and the existing auth-security suite.
    await server.db.query("UPDATE users SET totp_last_step=NULL WHERE id=$1", [userId]);
    return totpCode(secret, Math.floor(Date.now() / 30_000));
  }

  async function createMfaUser(email: string): Promise<{
    userId: string;
    secret: string;
    client: TestClient;
  }> {
    const userId = await createUserViaAdmin(admin, {
      email,
      displayName: email,
      roleId: userRoleId,
      password: PASSWORD,
    });
    const bootstrap = new TestClient(server.baseUrl);
    expect((await bootstrap.login(email, PASSWORD)).status).toBe(200);
    await forceRecentAuth(server, userId);
    const setup = await bootstrap.post<{ secret: string }>("/api/v1/auth/mfa/setup", {});
    expect(setup.status).toBe(200);
    const enable = await bootstrap.post("/api/v1/auth/mfa/enable", {
      code: totpCode(setup.data.secret, Math.floor(Date.now() / 30_000)),
    });
    expect(enable.status, JSON.stringify(enable.data)).toBe(200);
    await bootstrap.post("/api/v1/auth/logout", {});

    const client = new TestClient(server.baseUrl);
    const login = await client.login(email, PASSWORD, {
      totp: await nextTotp(userId, setup.data.secret),
    });
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    await forceRecentAuth(server, userId);
    return { userId, secret: setup.data.secret, client };
  }

  async function multiFactorClient(email: string, userId: string, secret: string): Promise<TestClient> {
    const client = new TestClient(server.baseUrl);
    const login = await client.login(email, PASSWORD, { totp: await nextTotp(userId, secret) });
    expect(login.status, JSON.stringify(login.data)).toBe(200);
    await forceRecentAuth(server, userId);
    return client;
  }

  async function enrollDevice(client: TestClient): Promise<EnrolledDevice> {
    const key = await SoftDeviceKey.create();
    const options = await client.post<{ challengeId: string; challenge: string }>(
      "/api/v1/auth/devices/register/options",
      {},
    );
    expect(options.status, JSON.stringify(options.data)).toBe(200);
    const signature = await key.sign(options.data.challenge);
    const verify = await client.post<{ device: { id: string } }>(
      "/api/v1/auth/devices/register/verify",
      {
        challengeId: options.data.challengeId,
        label: "Test Browser",
        publicKeyJwk: key.publicJwk,
        signature,
      },
    );
    expect(verify.status, JSON.stringify(verify.data)).toBe(201);
    return { key, deviceId: verify.data.device.id };
  }

  async function beginStepUp(client: TestClient, email: string): Promise<StepUp> {
    const result = await client.login(email, PASSWORD);
    expect(result.status, JSON.stringify(result.data)).toBe(200);
    const stepUp = result.data as StepUp;
    expect(stepUp.stepUp).toBe("device");
    return stepUp;
  }

  async function assertStepUp(
    client: TestClient,
    key: SoftDeviceKey,
    stepUp: StepUp,
  ): Promise<ApiResult> {
    const signature = await key.sign(stepUp.challenge);
    return client
      .deviceOnly()
      .post("/api/v1/auth/devices/assert", { challengeId: stepUp.challengeId, signature }, false);
  }

  async function activeDevices(userId: string): Promise<number> {
    const row = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM trusted_devices WHERE user_id=$1 AND status='active'",
      [userId],
    );
    return Number(row.rows[0]?.count ?? 0);
  }

  it("requires policy on, TOTP, multi-factor and a recent login for enrollment", async () => {
    const user = await createMfaUser("device-gates@test.local");
    await disablePolicy();

    const disabled = await user.client.post("/api/v1/auth/devices/register/options", {});
    expect(disabled.status).toBe(403);
    expect((disabled.data as { error?: { code?: string } }).error?.code).toBe("TRUSTED_DEVICES_DISABLED");

    await enablePolicy();

    // A password-only session is single_factor even with the policy on.
    const plainEmail = "device-plain@test.local";
    await createUserViaAdmin(admin, {
      email: plainEmail,
      displayName: "Plain",
      roleId: userRoleId,
      password: PASSWORD,
    });
    const plain = new TestClient(server.baseUrl);
    expect((await plain.login(plainEmail, PASSWORD)).status).toBe(200);
    const singleFactor = await plain.post("/api/v1/auth/devices/register/options", {});
    expect(singleFactor.status).toBe(403);
    expect((singleFactor.data as { error?: { code?: string } }).error?.code).toBe("MULTI_FACTOR_REQUIRED");

    // Plain HTTP / insecure cookies must refuse the whole feature.
    server.config.secureCookies = false;
    try {
      const insecure = await user.client.post("/api/v1/auth/devices/register/options", {});
      expect(insecure.status).toBe(403);
      expect((insecure.data as { error?: { code?: string } }).error?.code).toBe("SECURE_COOKIE_REQUIRED");
    } finally {
      server.config.secureCookies = true;
    }

    // A multi-factor session older than ten minutes cannot enroll.
    await server.db.query(
      "UPDATE auth_sessions SET reauth_at=now() - interval '11 minutes' WHERE user_id=$1",
      [user.userId],
    );
    const stale = await user.client.post("/api/v1/auth/devices/register/options", {});
    expect(stale.status).toBe(403);
    expect((stale.data as { error?: { code?: string } }).error?.code).toBe("STEP_UP_REQUIRED");
    await server.db.query("UPDATE auth_sessions SET reauth_at=now() WHERE user_id=$1", [user.userId]);
  });

  it("registers a strict public JWK and sets an HttpOnly, SameSite=Lax, scoped cookie", async () => {
    const user = await createMfaUser("device-register@test.local");
    await enablePolicy();

    const key = await SoftDeviceKey.create();
    const options = await user.client.post<{ challengeId: string; challenge: string }>(
      "/api/v1/auth/devices/register/options",
      {},
    );
    expect(options.status).toBe(200);
    const verify = await user.client.post("/api/v1/auth/devices/register/verify", {
      challengeId: options.data.challengeId,
      label: "Workstation",
      publicKeyJwk: key.publicJwk,
      signature: await key.sign(options.data.challenge),
    });
    expect(verify.status, JSON.stringify(verify.data)).toBe(201);

    const cookie = verify.headers.getSetCookie().find((value) => value.startsWith("np_device="));
    expect(cookie).toContain("HttpOnly");
    expect(cookie?.toLowerCase()).toContain("samesite=lax");
    expect(cookie).toContain("Path=/api/v1/auth");
    expect(cookie?.toLowerCase()).toContain("secure");
    expect(cookie).toContain(`Max-Age=${180 * 24 * 60 * 60}`);

    const body = JSON.stringify(verify.data);
    expect(body).not.toContain("public_key");
    expect(body).not.toContain("cookie_hash");
    expect(body).not.toContain(key.publicJwk.x);
    expect(body).not.toContain(key.publicJwk.y);

    // A private key member is never accepted, even with a valid signature.
    const second = await user.client.post<{ challengeId: string; challenge: string }>(
      "/api/v1/auth/devices/register/options",
      {},
    );
    const privateJwk = await user.client.post("/api/v1/auth/devices/register/verify", {
      challengeId: second.data.challengeId,
      publicKeyJwk: { ...key.publicJwk, d: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
      signature: await key.sign(second.data.challenge),
    });
    expect(privateJwk.status).toBe(400);
    expect((privateJwk.data as { error?: { code?: string } }).error?.code).toBe("BAD_REQUEST");

    const third = await user.client.post<{ challengeId: string; challenge: string }>(
      "/api/v1/auth/devices/register/options",
      {},
    );
    const wrongSignature = await user.client.post("/api/v1/auth/devices/register/verify", {
      challengeId: third.data.challengeId,
      publicKeyJwk: key.publicJwk,
      signature: await key.sign("some-other-challenge"),
    });
    expect(wrongSignature.status).toBe(400);
    expect((wrongSignature.data as { error?: { code?: string } }).error?.code).toBe("DEVICE_SIGNATURE_INVALID");

    const duplicateOptions = await user.client.post<{ challengeId: string; challenge: string }>(
      "/api/v1/auth/devices/register/options",
      {},
    );
    const duplicate = await user.client.post("/api/v1/auth/devices/register/verify", {
      challengeId: duplicateOptions.data.challengeId,
      publicKeyJwk: key.publicJwk,
      signature: await key.sign(duplicateOptions.data.challenge),
    });
    expect(duplicate.status).toBe(409);
    expect((duplicate.data as { error?: { code?: string } }).error?.code).toBe("DEVICE_KEY_ALREADY_REGISTERED");

    expect(await activeDevices(user.userId)).toBe(1);
  });

  it("completes password + device assertion, rotates the cookie, and rejects replay and unknown devices", async () => {
    const user = await createMfaUser("device-login@test.local");
    await enablePolicy();
    const { key } = await enrollDevice(user.client);

    await user.client.post("/api/v1/auth/logout", {});
    const stepUp = await beginStepUp(user.client, "device-login@test.local");
    const expiresIn = new Date(stepUp.expiresAt).getTime() - Date.now();
    expect(expiresIn).toBeGreaterThan(50_000);
    expect(expiresIn).toBeLessThanOrEqual(61_000);

    // A bad signature burns the challenge.
    const bad = await user.client
      .deviceOnly()
      .post("/api/v1/auth/devices/assert", {
        challengeId: stepUp.challengeId,
        signature: await key.sign("wrong-challenge"),
      }, false);
    expect(bad.status).toBe(401);
    const afterBad = await assertStepUp(user.client, key, stepUp);
    expect(afterBad.status).toBe(401);

    const second = await beginStepUp(user.client, "device-login@test.local");
    const oldCookie = user.client.deviceCookie;
    const assertion = await assertStepUp(user.client, key, second);
    expect(assertion.status, JSON.stringify(assertion.data)).toBe(200);
    expect((assertion.data as { method?: string }).method).toBe("trusted_device");

    const asserted = new TestClient(server.baseUrl);
    asserted.cookie = assertion.headers.getSetCookie()
      .find((value) => value.startsWith("np_session="))!
      .split(";")[0]!;
    // The assertion response rotated np_device; a stale identifier cannot replay.
    const rotated = assertion.headers.getSetCookie().find((value) => value.startsWith("np_device="));
    expect(rotated).toBeTruthy();
    expect(rotated).not.toBe(oldCookie);

    const session = await server.db.query<{ assurance: string; device_id: string | null }>(
      "SELECT assurance, device_id FROM auth_sessions WHERE token_hash=$1",
      [sha256Hex(asserted.cookie.slice("np_session=".length))],
    );
    expect(session.rows[0]?.assurance).toBe("multi_factor");
    expect(session.rows[0]?.device_id).toBeTruthy();

    const me = await asserted.get("/api/v1/auth/me");
    expect(me.status).toBe(200);

    // The old cookie plus the consumed challenge is rejected.
    const replay = new TestClient(server.baseUrl);
    replay.deviceCookie = oldCookie;
    const replayResult = await replay.post(
      "/api/v1/auth/devices/assert",
      { challengeId: second.challengeId, signature: await key.sign(second.challenge) },
      false,
    );
    expect(replayResult.status).toBe(401);

    // Cookie-less password login still requires TOTP.
    const cookieLess = new TestClient(server.baseUrl);
    const noDevice = await cookieLess.login("device-login@test.local", PASSWORD);
    expect(noDevice.status).toBe(401);
    expect((noDevice.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");

    // The same browser cookie for a different user never grants a step-up.
    const other = await createMfaUser("device-other-user@test.local");
    await user.client.post("/api/v1/auth/logout", {});
    const sharedBrowser = await user.client.login("device-other-user@test.local", PASSWORD);
    expect(sharedBrowser.status).toBe(401);
    expect((sharedBrowser.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");
    expect(await activeDevices(other.userId)).toBe(0);

    // A cookie set before authentication is unknown and gets the normal MFA
    // path without adding an account penalty (no code was attempted).
    const beforeUnknown = await server.db.query<{ failed_login_count: number }>(
      "SELECT failed_login_count FROM users WHERE id=$1",
      [user.userId],
    );
    const unknown = new TestClient(server.baseUrl);
    unknown.deviceCookie = `np_device=${"A".repeat(43)}`;
    const unknownLogin = await unknown.login("device-login@test.local", PASSWORD);
    expect(unknownLogin.status).toBe(401);
    expect((unknownLogin.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");
    const afterUnknown = await server.db.query<{ failed_login_count: number }>(
      "SELECT failed_login_count FROM users WHERE id=$1",
      [user.userId],
    );
    expect(afterUnknown.rows[0]?.failed_login_count).toBe(beforeUnknown.rows[0]?.failed_login_count);
  });

  it("revokes device-bound sessions and wins the assert/revoke race", async () => {
    const user = await createMfaUser("device-revoke@test.local");
    await enablePolicy();
    const { key, deviceId } = await enrollDevice(user.client);

    await user.client.post("/api/v1/auth/logout", {});
    const stepUp = await beginStepUp(user.client, "device-revoke@test.local");
    const assertion = await assertStepUp(user.client, key, stepUp);
    expect(assertion.status).toBe(200);
    const bound = new TestClient(server.baseUrl);
    bound.cookie = assertion.headers.getSetCookie()
      .find((value) => value.startsWith("np_session="))!
      .split(";")[0]!;
    expect((await bound.get("/api/v1/auth/me")).status).toBe(200);

    const revoked = await admin.delete(`/api/v1/admin/security/trusted-devices/${deviceId}`);
    expect(revoked.status, JSON.stringify(revoked.data)).toBe(200);
    expect((await bound.get("/api/v1/auth/me")).status).toBe(401);
    const remaining = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM auth_sessions WHERE device_id=$1 AND revoked_at IS NULL",
      [deviceId],
    );
    expect(remaining.rows[0]?.count).toBe("0");

    // Race a fresh assertion against revocation; final state must be fully revoked.
    const raced = await createMfaUser("device-race@test.local");
    const racedDevice = await enrollDevice(raced.client);
    await raced.client.post("/api/v1/auth/logout", {});
    const racedStep = await beginStepUp(raced.client, "device-race@test.local");
    const racedSignature = await racedDevice.key.sign(racedStep.challenge);
    const [assertResult, revokeResult] = await Promise.all([
      raced.client
        .deviceOnly()
        .post("/api/v1/auth/devices/assert", {
          challengeId: racedStep.challengeId,
          signature: racedSignature,
        }, false),
      admin.delete(`/api/v1/admin/security/trusted-devices/${racedDevice.deviceId}`),
    ]);
    expect([200, 401]).toContain(assertResult.status);
    expect(revokeResult.status).toBe(200);
    const raceState = await server.db.query<{ active_device: string; active_sessions: string }>(
      `SELECT
         (SELECT count(*)::text FROM trusted_devices WHERE id=$1 AND status='active') AS active_device,
         (SELECT count(*)::text FROM auth_sessions WHERE device_id=$1 AND revoked_at IS NULL) AS active_sessions`,
      [racedDevice.deviceId],
    );
    expect(raceState.rows[0]?.active_device).toBe("0");
    expect(raceState.rows[0]?.active_sessions).toBe("0");
  });

  it("falls back to MFA on policy off, user-agent change, expiry and skipDevice", async () => {
    const user = await createMfaUser("device-policy@test.local");
    await enablePolicy();
    await enrollDevice(user.client);
    await user.client.post("/api/v1/auth/logout", {});

    // Policy off: a valid cookie gives no shortcut and no failed-login penalty.
    await disablePolicy();
    const whenOff = await user.client.login("device-policy@test.local", PASSWORD);
    expect(whenOff.status).toBe(401);
    const afterOff = await server.db.query<{ failed_login_count: number }>(
      "SELECT failed_login_count FROM users WHERE id=$1",
      [user.userId],
    );
    expect(afterOff.rows[0]?.failed_login_count).toBe(0);
    await enablePolicy();

    // User-agent change is a step-up signal.
    const uaChanged = await user.client.login("device-policy@test.local", PASSWORD, {}, {
      "user-agent": "Different Browser/9.9",
    });
    expect(uaChanged.status).toBe(401);
    expect((uaChanged.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");

    // skipDevice forces the conservative MFA path even for a trusted browser.
    const skipped = await user.client.login("device-policy@test.local", PASSWORD, { skipDevice: true });
    expect(skipped.status).toBe(401);
    expect((skipped.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");

    // Lowering the policy to one day expires the device immediately.
    await enablePolicy(1);
    await server.db.query(
      "UPDATE trusted_devices SET created_at=now() - interval '2 days' WHERE user_id=$1",
      [user.userId],
    );
    const expired = await user.client.login("device-policy@test.local", PASSWORD);
    expect(expired.status).toBe(401);
    expect((expired.data as { error?: { code?: string } }).error?.code).toBe("MFA_REQUIRED");

    // The normal TOTP path still works after every fallback.
    const withTotp = await user.client.login("device-policy@test.local", PASSWORD, {
      totp: await nextTotp(user.userId, user.secret),
    });
    expect(withTotp.status, JSON.stringify(withTotp.data)).toBe(200);
  });

  it("enforces the per-user cap and serializes concurrent registrations", async () => {
    const user = await createMfaUser("device-cap@test.local");
    await enablePolicy();
    for (let index = 0; index < DEVICE_LIMIT; index++) {
      await enrollDevice(user.client);
    }
    expect(await activeDevices(user.userId)).toBe(DEVICE_LIMIT);
    const overCap = await user.client.post("/api/v1/auth/devices/register/options", {});
    expect(overCap.status).toBe(409);
    expect((overCap.data as { error?: { code?: string } }).error?.code).toBe("DEVICE_LIMIT_REACHED");

    const racer = await createMfaUser("device-cap-race@test.local");
    for (let index = 0; index < DEVICE_LIMIT - 1; index++) {
      await enrollDevice(racer.client);
    }
    const keys = await Promise.all([SoftDeviceKey.create(), SoftDeviceKey.create()]);
    const options = await Promise.all(
      keys.map(() => racer.client.post<{ challengeId: string; challenge: string }>(
        "/api/v1/auth/devices/register/options",
        {},
      )),
    );
    expect(options.every((result) => result.status === 200)).toBe(true);
    const signed = await Promise.all(
      keys.map(async (key, index) => ({
        challengeId: options[index]!.data.challengeId,
        publicKeyJwk: key.publicJwk,
        signature: await key.sign(options[index]!.data.challenge),
      })),
    );
    const raced = await Promise.all(
      signed.map((body) => racer.client.post("/api/v1/auth/devices/register/verify", body)),
    );
    expect(raced.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(await activeDevices(racer.userId)).toBe(DEVICE_LIMIT);
  });

  it("revokes devices on password change, recovery-code rotation and MFA disable", async () => {
    await enablePolicy();

    // Password change: current session survives, devices do not.
    const passwordUser = await createMfaUser("device-password@test.local");
    await enrollDevice(passwordUser.client);
    const changed = await passwordUser.client.post("/api/v1/auth/change-password", {
      currentPassword: PASSWORD,
      newPassword: "Device!Pass2027",
    });
    expect(changed.status, JSON.stringify(changed.data)).toBe(200);
    expect(await activeDevices(passwordUser.userId)).toBe(0);
    expect((await passwordUser.client.get("/api/v1/auth/me")).status).toBe(200);
    const changedCookieLogin = await passwordUser.client.login("device-password@test.local", "Device!Pass2027");
    expect(changedCookieLogin.status).toBe(401);

    // Recovery-code regeneration: other sessions and devices are revoked.
    const recoveryUser = await createMfaUser("device-recovery@test.local");
    await enrollDevice(recoveryUser.client);
    const secondSession = await multiFactorClient(
      "device-recovery@test.local",
      recoveryUser.userId,
      recoveryUser.secret,
    );
    const regenerated = await recoveryUser.client.post("/api/v1/auth/mfa/recovery-codes", {});
    expect(regenerated.status, JSON.stringify(regenerated.data)).toBe(200);
    expect(await activeDevices(recoveryUser.userId)).toBe(0);
    expect((await secondSession.get("/api/v1/auth/me")).status).toBe(401);
    expect((await recoveryUser.client.get("/api/v1/auth/me")).status).toBe(200);

    // MFA disable: devices and device-bound sessions are revoked.
    const mfaUser = await createMfaUser("device-mfa-disable@test.local");
    const device = await enrollDevice(mfaUser.client);
    await mfaUser.client.post("/api/v1/auth/logout", {});
    const stepUp = await beginStepUp(mfaUser.client, "device-mfa-disable@test.local");
    const assertion = await assertStepUp(mfaUser.client, device.key, stepUp);
    expect(assertion.status).toBe(200);
    const bound = new TestClient(server.baseUrl);
    bound.cookie = assertion.headers.getSetCookie()
      .find((value) => value.startsWith("np_session="))!
      .split(";")[0]!;
    expect((await bound.get("/api/v1/auth/me")).status).toBe(200);

    // Disable MFA from a fresh TOTP session so the device-bound assertion
    // session is not the one preserved by exceptSessionId.
    const disablingSession = await multiFactorClient(
      "device-mfa-disable@test.local",
      mfaUser.userId,
      mfaUser.secret,
    );
    const disable = await disablingSession.post("/api/v1/auth/mfa/disable", {
      code: await nextTotp(mfaUser.userId, mfaUser.secret),
    });
    expect(disable.status, JSON.stringify(disable.data)).toBe(200);
    expect(await activeDevices(mfaUser.userId)).toBe(0);
    expect((await bound.get("/api/v1/auth/me")).status).toBe(401);
    expect((await disablingSession.get("/api/v1/auth/me")).status).toBe(200);
  });

  it("revokes devices on admin password reset, suspension and delete", async () => {
    await enablePolicy();

    const resetUser = await createMfaUser("device-admin-reset@test.local");
    await enrollDevice(resetUser.client);
    const reset = await admin.post(`/api/v1/admin/users/${resetUser.userId}/reset-password`, {});
    expect(reset.status, JSON.stringify(reset.data)).toBe(200);
    expect(await activeDevices(resetUser.userId)).toBe(0);
    expect((await resetUser.client.get("/api/v1/auth/me")).status).toBe(401);
    const resetCredentials = await server.db.query<{ totp_enabled: boolean; totp_secret: string | null }>(
      "SELECT totp_enabled, totp_secret FROM users WHERE id=$1",
      [resetUser.userId],
    );
    expect(resetCredentials.rows[0]?.totp_enabled).toBe(false);
    expect(resetCredentials.rows[0]?.totp_secret).toBeNull();

    const suspendUser = await createMfaUser("device-admin-suspend@test.local");
    await enrollDevice(suspendUser.client);
    const suspend = await admin.patch(`/api/v1/admin/users/${suspendUser.userId}`, { status: "suspended" });
    expect(suspend.status).toBe(200);
    expect(await activeDevices(suspendUser.userId)).toBe(0);
    expect((await suspendUser.client.get("/api/v1/auth/me")).status).toBe(401);

    const deleteUser = await createMfaUser("device-admin-delete@test.local");
    await enrollDevice(deleteUser.client);
    const deleted = await admin.delete(`/api/v1/admin/users/${deleteUser.userId}`);
    expect(deleted.status).toBe(200);
    expect(await activeDevices(deleteUser.userId)).toBe(0);
    expect((await deleteUser.client.get("/api/v1/auth/me")).status).toBe(401);
  });

  it("requires an explicit re-authentication proof before a credential change", async () => {
    await enablePolicy();
    const user = await createMfaUser("device-reauth@test.local");
    await server.db.query(
      "UPDATE auth_sessions SET reauth_at=now() - interval '11 minutes' WHERE user_id=$1",
      [user.userId],
    );
    const stale = await user.client.post("/api/v1/auth/devices/register/options", {});
    expect(stale.status).toBe(403);
    expect((stale.data as { error?: { code?: string } }).error?.code).toBe("STEP_UP_REQUIRED");

    const reauth = await user.client.post("/api/v1/auth/reauth", {
      password: PASSWORD,
      totp: await nextTotp(user.userId, user.secret),
    });
    expect(reauth.status, JSON.stringify(reauth.data)).toBe(200);
    const fresh = await user.client.post("/api/v1/auth/devices/register/options", {});
    expect(fresh.status, JSON.stringify(fresh.data)).toBe(200);
  });

  it("revokes devices on passkey add and remove", async () => {
    await enablePolicy();
    const user = await createMfaUser("device-passkey@test.local");
    await enrollDevice(user.client);
    const authenticator = new SoftAuthenticator({
      userId: user.userId,
      rpId: server.webauthnRpId,
      origin: server.webauthnOrigin,
    });
    const options = await user.client.post<{ challengeId: string; options: { challenge: string } }>(
      "/api/v1/auth/webauthn/register/options",
      {},
    );
    expect(options.status, JSON.stringify(options.data)).toBe(200);
    const registered = await user.client.post<{ credential: { id: string } }>(
      "/api/v1/auth/webauthn/register/verify",
      {
        challengeId: options.data.challengeId,
        label: "Test passkey",
        credential: authenticator.registrationResponse(options.data.options.challenge),
      },
    );
    expect(registered.status, JSON.stringify(registered.data)).toBe(201);
    expect(await activeDevices(user.userId)).toBe(0);

    // The same session is still multi-factor and can enroll again.
    await enrollDevice(user.client);
    expect(await activeDevices(user.userId)).toBe(1);
    const removed = await user.client.delete(
      `/api/v1/auth/webauthn/credentials/${registered.data.credential.id}`,
    );
    expect(removed.status, JSON.stringify(removed.data)).toBe(200);
    expect(await activeDevices(user.userId)).toBe(0);
  });

  it("keeps the device on logout but signs out and clears it on self-removal", async () => {
    await enablePolicy();
    const user = await createMfaUser("device-self@test.local");
    const { key, deviceId } = await enrollDevice(user.client);
    const cookieBefore = user.client.deviceCookie;

    await user.client.post("/api/v1/auth/logout", {});
    expect(user.client.deviceCookie).toBe(cookieBefore);
    const row = await server.db.query<{ status: string }>(
      "SELECT status FROM trusted_devices WHERE id=$1",
      [deviceId],
    );
    expect(row.rows[0]?.status).toBe("active");

    // The device still completes a fresh password + assertion.
    const stepUp = await beginStepUp(user.client, "device-self@test.local");
    const assertion = await assertStepUp(user.client, key, stepUp);
    expect(assertion.status).toBe(200);
    user.client.deviceCookie = assertion.headers.getSetCookie()
      .find((value) => value.startsWith("np_device="))!
      .split(";")[0]!;
    const self = new TestClient(server.baseUrl);
    self.cookie = assertion.headers.getSetCookie()
      .find((value) => value.startsWith("np_session="))!
      .split(";")[0]!;
    self.deviceCookie = user.client.deviceCookie;
    self.csrf = assertion.headers.getSetCookie()
      .find((value) => value.startsWith("np_csrf="))!
      .split(";")[0]!
      .split("=")[1]!;
    self.csrfCookie = `np_csrf=${self.csrf}`;

    const removed = await self.delete(`/api/v1/auth/devices/${deviceId}`);
    expect(removed.status, JSON.stringify(removed.data)).toBe(200);
    expect((removed.data as { signedOut?: boolean }).signedOut).toBe(true);
    expect((await self.get("/api/v1/auth/me")).status).toBe(401);
    expect(self.deviceCookie).toBe("");
    const revoked = await server.db.query<{ status: string }>(
      "SELECT status FROM trusted_devices WHERE id=$1",
      [deviceId],
    );
    expect(revoked.rows[0]?.status).toBe("revoked");
  });

  it("gates admin policy/listing and audits device mutations", async () => {
    await enablePolicy();
    const user = await createMfaUser("device-admin@test.local");
    const { deviceId } = await enrollDevice(user.client);

    const plain = new TestClient(server.baseUrl);
    expect((await plain.login(server.adminUsername, "wrong-password")).status).toBe(401);
    const plainEmail = "device-admin-plain@test.local";
    await createUserViaAdmin(admin, {
      email: plainEmail,
      displayName: "Plain",
      roleId: userRoleId,
      password: PASSWORD,
    });
    const plainUser = new TestClient(server.baseUrl);
    expect((await plainUser.login(plainEmail, PASSWORD)).status).toBe(200);
    expect((await plainUser.get("/api/v1/admin/security/trusted-devices/policy")).status).toBe(403);

    const readRole = await admin.post<{ id: string }>("/api/v1/admin/roles", {
      key: `device_reader_${Date.now()}`,
      name: "Device Reader",
      description: "security.read only",
      permissions: ["security.read"],
    });
    expect(readRole.status).toBe(201);
    const readerEmail = "device-admin-reader@test.local";
    await createUserViaAdmin(admin, {
      email: readerEmail,
      displayName: "Reader",
      roleId: readRole.data.id,
      password: PASSWORD,
    });
    const reader = new TestClient(server.baseUrl);
    expect((await reader.login(readerEmail, PASSWORD)).status).toBe(200);
    const policyRead = await reader.get<{ policy: { mode: string }; available: boolean }>(
      "/api/v1/admin/security/trusted-devices/policy",
    );
    expect(policyRead.status).toBe(200);
    expect(policyRead.data.available).toBe(true);
    expect(policyRead.data.policy.mode).toBe("optional");
    const forbiddenPolicy = await reader.put("/api/v1/admin/security/trusted-devices/policy", {
      mode: "off",
      trustDays: 30,
    });
    expect(forbiddenPolicy.status).toBe(403);

    const badPolicy = await admin.put("/api/v1/admin/security/trusted-devices/policy", {
      mode: "required",
      trustDays: 30,
    });
    expect(badPolicy.status).toBe(400);
    const badDays = await admin.put("/api/v1/admin/security/trusted-devices/policy", {
      mode: "optional",
      trustDays: 0,
    });
    expect(badDays.status).toBe(400);

    const list = await admin.get<{ devices: unknown[]; meta: { total: number } }>(
      "/api/v1/admin/security/trusted-devices?pageSize=200",
    );
    expect(list.status).toBe(200);
    expect(list.data.meta.total).toBeGreaterThanOrEqual(1);
    const raw = JSON.stringify(list.data);
    expect(raw).not.toContain("public_key");
    expect(raw).not.toContain("cookie_hash");
    expect(raw).not.toContain("signature");

    const policyAudit = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_events WHERE action='security.trusted_device_policy_updated'",
    );
    expect(Number(policyAudit.rows[0]?.count)).toBeGreaterThan(0);

    const revoke = await admin.delete(`/api/v1/admin/security/trusted-devices/${deviceId}`);
    expect(revoke.status).toBe(200);
    const revokeAudit = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_events WHERE action='security.trusted_device_revoked'",
    );
    expect(Number(revokeAudit.rows[0]?.count)).toBeGreaterThan(0);

    const revokeAll = await admin.post(
      `/api/v1/admin/security/trusted-devices/users/${user.userId}/revoke-all`,
      {},
    );
    expect(revokeAll.status).toBe(200);
    const revokeAllAudit = await server.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_events WHERE action='security.trusted_devices_revoked_all'",
    );
    expect(Number(revokeAllAudit.rows[0]?.count)).toBeGreaterThan(0);
  });

  it("keeps the shared session issuer authoritative for OIDC, directory, passkey and device sessions", async () => {
    const email = "device-assurance@test.local";
    const userId = await createUserViaAdmin(admin, {
      email,
      displayName: "Assurance",
      roleId: userRoleId,
      password: PASSWORD,
    });
    const meta = { ip: "127.0.0.1", userAgent: "issuer-test" };

    async function assuranceOf(method: "oidc" | "directory" | "passkey"): Promise<string> {
      const result = await issueSessionForUser(server.db, server.config, userId, meta, method);
      const row = await server.db.query<{ assurance: string }>(
        "SELECT assurance FROM auth_sessions WHERE token_hash=$1",
        [sha256Hex(result.sessionToken)],
      );
      return row.rows[0]!.assurance;
    }

    // Federation cannot prove a local second factor, so it is single_factor and
    // can never manage trusted browsers. A passkey is inherently multi-factor.
    expect(await assuranceOf("oidc")).toBe("single_factor");
    expect(await assuranceOf("directory")).toBe("single_factor");
    expect(await assuranceOf("passkey")).toBe("multi_factor");
    await expect(
      issueSessionForUser(server.db, server.config, userId, meta, "trusted_device", {
        assurance: "multi_factor",
      }),
    ).rejects.toThrow(/device binding/);
  });
});
