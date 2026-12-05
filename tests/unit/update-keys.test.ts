import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadUpdateKeyRing } from "../../apps/api/src/services/updates.js";

const { publicKey } = generateKeyPairSync("ed25519");
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const { publicKey: x25519Public } = generateKeyPairSync("x25519");
const X25519_PEM = x25519Public.export({ type: "spki", format: "pem" }).toString();

describe("update key ring loading", () => {
  it("is unconfigured and fail-closed with no environment", () => {
    const state = loadUpdateKeyRing({});
    expect(state.configured).toBe(false);
    expect(state.keyRing.keys).toEqual({});
    expect(state.error).toBeUndefined();
  });

  it("loads a flat key map and a structured map with revoked ids", () => {
    const flat = loadUpdateKeyRing({ NETPLUS_UPDATE_PUBLIC_KEYS: JSON.stringify({ "update-a": PUBLIC_PEM }) });
    expect(flat).toMatchObject({ configured: true, keyRing: { keys: { "update-a": PUBLIC_PEM } } });

    const structured = loadUpdateKeyRing({
      NETPLUS_UPDATE_PUBLIC_KEYS: JSON.stringify({
        keys: { "update-a": PUBLIC_PEM },
        revoked: ["update-old"],
      }),
      NETPLUS_UPDATE_REVOKED_KEYS: "update-older, update-a",
    });
    expect(structured.configured).toBe(true);
    expect(structured.keyRing.revoked).toEqual(["update-older", "update-a", "update-old"]);
  });

  it("denies invalid JSON, non-Ed25519 keys and invalid ids", () => {
    expect(loadUpdateKeyRing({ NETPLUS_UPDATE_PUBLIC_KEYS: "{not-json" })).toMatchObject({
      configured: false,
      error: expect.stringContaining("not valid JSON"),
    });
    expect(loadUpdateKeyRing({ NETPLUS_UPDATE_PUBLIC_KEYS: JSON.stringify({ "update-a": X25519_PEM }) })).toMatchObject({
      configured: false,
      error: expect.stringContaining("not an Ed25519 public key"),
    });
    expect(loadUpdateKeyRing({ NETPLUS_UPDATE_PUBLIC_KEYS: JSON.stringify({ "bad id!": PUBLIC_PEM }) })).toMatchObject({
      configured: false,
    });
    expect(loadUpdateKeyRing({ NETPLUS_UPDATE_PUBLIC_KEYS: JSON.stringify({ keys: [] }) })).toMatchObject({
      configured: false,
      error: expect.stringContaining("must be an object"),
    });
  });
});
