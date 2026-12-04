import { describe, expect, it } from "vitest";

import {
  GatewayTicketSigner,
  OneTimeTicketStore,
  type GatewayTicketBinding,
} from "../../apps/api/src/transport/rdp-gateway/gateway-ticket.js";
import { RdpGatewayError } from "../../apps/api/src/transport/rdp-gateway/errors.js";

const SECRET = "test-session-secret-that-is-long-enough-123456";
const BINDING: GatewayTicketBinding = {
  sessionId: "ses-1",
  userId: "usr-1",
  applicationId: "app-1",
  targetId: "rdp-1",
  gatewayId: "netplus",
};
const NOW = 1_800_000_000_000;

function signer(nowMs = NOW, ttlSeconds = 30): GatewayTicketSigner {
  return new GatewayTicketSigner({
    secret: SECRET,
    ttlSeconds,
    bootNonce: Buffer.alloc(32, 7),
    now: () => nowMs,
  });
}

describe("RDP gateway tickets", () => {
  it("mints a short-lived, one-time ticket bound to session/user/app/target/gateway", () => {
    const s = signer();
    const store = new OneTimeTicketStore();
    const token = s.mint(BINDING);
    expect(token.startsWith("np6.")).toBe(true);
    expect(token).not.toContain(BINDING.sessionId);

    const payload = s.verify(token, BINDING, store);
    expect(payload).toMatchObject(BINDING);
    expect(payload.exp - payload.iat).toBe(30);
    expect(store.size).toBe(1);
  });

  it("rejects replay after the JTI is consumed", () => {
    const s = signer();
    const store = new OneTimeTicketStore();
    const token = s.mint(BINDING);
    s.verify(token, BINDING, store);
    expect(() => s.verify(token, BINDING, store)).toThrowError(
      expect.objectContaining({ code: "rdp_ticket_replayed" }),
    );
  });

  it("rejects tampering, wrong bindings and expired tickets", () => {
    const s = signer();
    const store = new OneTimeTicketStore();
    const token = s.mint(BINDING);

    const tampered = token.replace(/.$/, (char) => (char === "A" ? "B" : "A"));
    expect(() => s.verify(tampered, BINDING, store)).toThrow(/signature/);

    expect(() =>
      s.verify(token, { ...BINDING, userId: "usr-2" }, store),
    ).toThrow(/different session/);

    const expired = s.mint(BINDING);
    expect(() => s.verify(expired, BINDING, store, NOW + 31_000)).toThrowError(
      expect.objectContaining({ code: "rdp_ticket_expired" }),
    );
  });

  it("does not consume a ticket when binding validation fails", () => {
    const s = signer();
    const store = new OneTimeTicketStore();
    const token = s.mint(BINDING);
    expect(() =>
      s.verify(token, { ...BINDING, targetId: "rdp-2" }, store),
    ).toThrow();
    expect(store.size).toBe(0);
    expect(s.verify(token, BINDING, store)).toMatchObject(BINDING);
  });

  it("treats a ticket signed by another boot nonce as invalid after restart", () => {
    const first = signer();
    const second = new GatewayTicketSigner({
      secret: SECRET,
      ttlSeconds: 30,
      bootNonce: Buffer.alloc(32, 8),
      now: () => NOW,
    });
    const token = first.mint(BINDING);
    expect(() =>
      second.verify(token, BINDING, new OneTimeTicketStore()),
    ).toThrow(/signature/);
  });

  it("rejects TTLs outside the 5-60 second bound and malformed tokens", () => {
    expect(() => signer(NOW, 4)).toThrow(/TTL/);
    expect(() => signer(NOW, 61)).toThrow(/TTL/);
    const s = signer();
    for (const bad of ["", "np6.", "np6.a.b.c", "nope.abc.def"]) {
      expect(() => s.verify(bad, BINDING, new OneTimeTicketStore())).toThrow(
        RdpGatewayError,
      );
    }
  });

  it("contains no password or host field even if a caller passes extra data", () => {
    const s = signer();
    const token = s.mint({
      ...BINDING,
      password: "should-not-be-here",
    } as GatewayTicketBinding);
    const decoded = JSON.parse(
      Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"),
    );
    expect(JSON.stringify(decoded)).not.toContain("should-not-be-here");
    expect(Object.keys(decoded).sort()).toEqual([
      "aid",
      "exp",
      "gw",
      "iat",
      "jti",
      "sid",
      "tid",
      "typ",
      "uid",
      "v",
    ]);
  });

  it("bounds the in-process replay store", () => {
    const store = new OneTimeTicketStore(1);
    store.consume("a", 100, 0);
    expect(() => store.consume("b", 100, 0)).toThrowError(
      expect.objectContaining({ code: "rdp_ticket_store_full" }),
    );
    store.prune(101);
    expect(store.size).toBe(0);
    store.consume("b", 100, 101);
  });
});
