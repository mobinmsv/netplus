import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildIceServers,
  buildTurnCredentials,
  clampTurnTtl,
  parseIceServerList,
  parseTurnUrls,
  TURN_DEFAULT_TTL_SECONDS,
  TURN_MAX_TTL_SECONDS,
  TURN_MIN_TTL_SECONDS,
} from "../../apps/api/src/transport/webrtc/ice.js";

const SECRET = "a-long-coturn-shared-secret-value";

describe("WebRTC ICE server parsing", () => {
  it("accepts a JSON array and filters unsupported or malformed entries", () => {
    const parsed = parseIceServerList(
      JSON.stringify([
        { urls: "stun:stun.example.com:3478" },
        { urls: ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:5349"] },
        { urls: "http://not-an-ice-url" },
        { urls: "stun:" },
        { nope: true },
        null,
      ]),
    );
    expect(parsed).toEqual([
      { urls: "stun:stun.example.com:3478" },
      { urls: ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:5349"] },
    ]);
  });

  it("accepts a comma-separated URL list and bounds it to four entries", () => {
    const parsed = parseIceServerList(
      "stun:a.example:3478, turn:b.example:3478?transport=tcp, https://bad, turns:c.example:5349, stun:d.example:3478, stun:e.example:3478",
    );
    expect(parsed).toEqual([
      { urls: "stun:a.example:3478" },
      { urls: "turn:b.example:3478?transport=tcp" },
      { urls: "turns:c.example:5349" },
      { urls: "stun:d.example:3478" },
    ]);
  });

  it("keeps only TURN URLs for dynamic credentials", () => {
    expect(
      parseTurnUrls("stun:a.example, turn:b.example:3478?transport=udp, turns:c.example:5349, turn:, https://x"),
    ).toEqual(["turn:b.example:3478?transport=udp", "turns:c.example:5349"]);
    expect(parseTurnUrls(undefined)).toEqual([]);
  });
});

describe("coturn REST credentials", () => {
  it("builds a deterministic expiry:nonce username and HMAC-SHA1 credential", () => {
    const servers = buildTurnCredentials({
      secret: SECRET,
      urls: ["turn:turn.example.com:3478", "turns:turn.example.com:5349"],
      ttlSeconds: 3600,
      nowSeconds: 1_700_000_000,
      nonce: "fixednonce",
    });
    const username = `1700003600:fixednonce`;
    const credential = createHmac("sha1", SECRET).update(username).digest("base64");
    expect(servers).toEqual([
      {
        urls: ["turn:turn.example.com:3478", "turns:turn.example.com:5349"],
        username,
        credential,
      },
    ]);
  });

  it("clamps TTLs and fails closed on a short or missing secret", () => {
    expect(clampTurnTtl(undefined)).toBe(TURN_DEFAULT_TTL_SECONDS);
    expect(clampTurnTtl("60")).toBe(TURN_MIN_TTL_SECONDS);
    expect(clampTurnTtl("999999")).toBe(TURN_MAX_TTL_SECONDS);
    expect(clampTurnTtl("not-a-number")).toBe(TURN_DEFAULT_TTL_SECONDS);
    expect(clampTurnTtl("")).toBe(TURN_DEFAULT_TTL_SECONDS);
    expect(clampTurnTtl("   ")).toBe(TURN_DEFAULT_TTL_SECONDS);
    expect(buildTurnCredentials({ secret: "short", urls: ["turn:x:3478"] })).toEqual([]);
    expect(buildTurnCredentials({ secret: SECRET, urls: [] })).toEqual([]);
    expect(buildTurnCredentials({ secret: SECRET, urls: ["stun:x:3478"] })).toEqual([]);
  });

  it("merges static ICE servers with dynamic TURN credentials and does not leak the secret", () => {
    const servers = buildIceServers({
      WEBRTC_ICE_SERVERS: "stun:stun.example.com:3478",
      TURN_URLS: "turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349",
      TURN_SHARED_SECRET: SECRET,
      TURN_TTL_SECONDS: "600",
    });
    expect(servers).toHaveLength(2);
    expect(servers[0]).toEqual({ urls: "stun:stun.example.com:3478" });
    expect(servers[1]?.urls).toEqual([
      "turn:turn.example.com:3478?transport=udp",
      "turns:turn.example.com:5349",
    ]);
    expect(servers[1]?.username).toMatch(/^\d+:[a-f0-9]{16}$/);
    expect(servers[1]?.credential).toBeTypeOf("string");
    expect(JSON.stringify(servers)).not.toContain(SECRET);
  });

  it("returns static servers only when TURN is not configured", () => {
    expect(buildIceServers({ WEBRTC_ICE_SERVERS: "stun:a.example:3478" })).toEqual([
      { urls: "stun:a.example:3478" },
    ]);
    expect(buildIceServers({ TURN_URLS: "turn:a.example:3478" })).toEqual([]);
    expect(buildIceServers({ TURN_SHARED_SECRET: SECRET })).toEqual([]);
    expect(buildIceServers({})).toEqual([]);
  });
});
