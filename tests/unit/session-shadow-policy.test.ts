import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signCompactToken } from "../../apps/api/src/lib/crypto.js";
import {
  MAX_OBSERVERS_PER_SESSION,
  OBSERVER_MAX_DURATION_SECONDS,
  OBSERVER_TICKET_TTL_SECONDS,
  canObserveSession,
  checkObserverTicket,
  issueObserverTicket,
  observerExpiry,
  observerMayReceiveServerMessage,
  observerSlotAvailable,
} from "../../apps/api/src/services/session-observer.js";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();

const INPUT = {
  observerId: "6a8a9d7e-1d72-4a9a-8fbb-4a3f5d5f2f10",
  sessionId: "0b9f6f4e-7a4d-4f7c-b3f7-9a7f4d3c2b1a",
  observerUserId: "c4e8f2a1-3b5d-4c6e-9f70-112233445566",
  orgId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
  authSessionId: "f0e1d2c3-b4a5-4968-8776-655443322110",
};

const NOW = Date.parse("2026-12-05T12:00:00.000Z");

describe("session observer policy", () => {
  it("requires an interactive permission, not read-only audit access", () => {
    expect(canObserveSession(["sessions.manage"])).toBe(true);
    expect(canObserveSession(["sessions.shadow"])).toBe(true);
    expect(canObserveSession(["sessions.read"])).toBe(false);
    expect(canObserveSession(["audit.read", "sessions.read"])).toBe(false);
    expect(canObserveSession([])).toBe(false);
  });

  it("never allows more than the configured observer slots", () => {
    expect(observerSlotAvailable(0)).toBe(true);
    expect(observerSlotAvailable(MAX_OBSERVERS_PER_SESSION - 1)).toBe(true);
    expect(observerSlotAvailable(MAX_OBSERVERS_PER_SESSION)).toBe(false);
    expect(observerSlotAvailable(MAX_OBSERVERS_PER_SESSION + 1)).toBe(false);
    expect(observerSlotAvailable(-1)).toBe(false);
  });

  it("bounds observation duration and ticket lifetime", () => {
    expect(OBSERVER_TICKET_TTL_SECONDS).toBeLessThanOrEqual(120);
    expect(OBSERVER_MAX_DURATION_SECONDS).toBeLessThanOrEqual(60 * 60);
    expect(observerExpiry(NOW).getTime()).toBe(NOW + OBSERVER_MAX_DURATION_SECONDS * 1000);
  });

  it("does not leak clipboard, file or owner-only notices to an observer socket", () => {
    expect(observerMayReceiveServerMessage("cursor")).toBe(true);
    expect(observerMayReceiveServerMessage("windowState")).toBe(true);
    expect(observerMayReceiveServerMessage("status")).toBe(true);
    expect(observerMayReceiveServerMessage("clipboard")).toBe(false);
    expect(observerMayReceiveServerMessage("clipboard.files")).toBe(false);
    expect(observerMayReceiveServerMessage("clipboard.files.result")).toBe(false);
    expect(observerMayReceiveServerMessage("notice")).toBe(false);
    expect(observerMayReceiveServerMessage(undefined)).toBe(false);
  });
});

describe("observer ticket", () => {
  it("issues a signed, session-bound short-lived ticket", () => {
    const issued = issueObserverTicket(privateKeyPem, INPUT, { now: NOW });
    expect(issued.expiresAt.getTime()).toBe(NOW + OBSERVER_TICKET_TTL_SECONDS * 1000);
    const checked = checkObserverTicket(issued.token, publicKeyPem, INPUT.sessionId, NOW + 1000);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.claims).toMatchObject({
      typ: "observer",
      jti: INPUT.observerId,
      sid: INPUT.sessionId,
      sub: INPUT.observerUserId,
      org: INPUT.orgId,
      asid: INPUT.authSessionId,
    });
  });

  it("rejects an expired ticket even when the signature is valid", () => {
    const issued = issueObserverTicket(privateKeyPem, INPUT, { now: NOW });
    const checked = checkObserverTicket(
      issued.token,
      publicKeyPem,
      INPUT.sessionId,
      NOW + (OBSERVER_TICKET_TTL_SECONDS + 1) * 1000,
    );
    expect(checked).toEqual({ ok: false, code: "expired" });
  });

  it("rejects a session ticket presented as an observer ticket", () => {
    const token = signCompactToken(
      { v: 1, typ: "session", sid: INPUT.sessionId, sub: INPUT.observerUserId, iat: Math.floor(NOW / 1000), exp: Math.floor(NOW / 1000) + 60 },
      privateKeyPem,
    );
    expect(checkObserverTicket(token, publicKeyPem, INPUT.sessionId, NOW)).toEqual({ ok: false, code: "wrong_type" });
  });

  it("rejects a ticket issued for another session", () => {
    const issued = issueObserverTicket(privateKeyPem, INPUT, { now: NOW });
    expect(checkObserverTicket(issued.token, publicKeyPem, "another-session", NOW)).toEqual({
      ok: false,
      code: "session_mismatch",
    });
  });

  it("rejects tickets missing the observer identity claims", () => {
    const token = signCompactToken(
      { v: 1, typ: "observer", sid: INPUT.sessionId, iat: Math.floor(NOW / 1000), exp: Math.floor(NOW / 1000) + 60 },
      privateKeyPem,
    );
    expect(checkObserverTicket(token, publicKeyPem, INPUT.sessionId, NOW)).toEqual({ ok: false, code: "missing_claims" });
  });

  it("rejects a ticket signed by a different key", () => {
    const issued = issueObserverTicket(privateKeyPem, INPUT, { now: NOW });
    const other = generateKeyPairSync("ed25519");
    const otherPublic = other.publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(checkObserverTicket(issued.token, otherPublic, INPUT.sessionId, NOW)).toEqual({ ok: false, code: "invalid" });
  });
});
