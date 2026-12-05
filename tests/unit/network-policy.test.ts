import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cidrContains,
  isLoopbackAddress,
  parseCidr,
  parseIp,
  resolveClientAddress,
} from "../../apps/api/src/lib/ip.js";
import {
  createGeoResolver,
  UnavailableGeoResolver,
  type GeoIpResolver,
  type GeoLookupResult,
  type GeoResolverStatus,
} from "../../apps/api/src/security/geo.js";
import {
  DEFAULT_NETWORK_POLICY,
  evaluateNetworkPolicy,
  type NetworkPolicySettings,
} from "../../apps/api/src/security/policy.js";

function settings(overrides: Partial<NetworkPolicySettings> = {}): NetworkPolicySettings {
  return { ...DEFAULT_NETWORK_POLICY, ...overrides };
}

function fakeResolver(countryCode: string | null): GeoIpResolver {
  const status: GeoResolverStatus = {
    kind: "maxmind-mmdb",
    state: "available",
    available: countryCode !== null,
    configured: true,
    databasePath: "C:\\geoip\\test.mmdb",
    databaseType: "Test-Country",
    buildEpoch: 1_700_000_000,
    error: countryCode === null ? "test resolver has no data" : null,
  };
  const lookup = (): GeoLookupResult =>
    countryCode === null
      ? { status: "not_found" }
      : { status: "resolved", countryCode };
  return {
    kind: "maxmind-mmdb",
    status: () => status,
    lookup,
  };
}

describe("IP and CIDR parsing", () => {
  it("normalizes IPv4 CIDRs and matches addresses inside and outside the range", () => {
    const cidr = parseCidr("192.168.001.0/24");
    // Leading zeros are not a valid IPv4 octet in modern parsers.
    expect(cidr).toBeNull();

    const parsed = parseCidr("192.168.1.0/24");
    expect(parsed?.normalized).toBe("192.168.1.0/24");
    expect(cidrContains(parsed!, parseIp("192.168.1.42")!)).toBe(true);
    expect(cidrContains(parsed!, parseIp("192.168.2.1")!)).toBe(false);
    expect(cidrContains(parsed!, parseIp("10.0.0.1")!)).toBe(false);
  });

  it("accepts a bare address as a host route", () => {
    expect(parseCidr("10.0.0.1")?.normalized).toBe("10.0.0.1/32");
    expect(parseCidr("::1")?.normalized).toBe("::1/128");
  });

  it("normalizes compressed IPv6 and matches prefixes bit by bit", () => {
    const parsed = parseCidr("2001:0db8::/32");
    expect(parsed?.normalized).toBe("2001:db8::/32");
    expect(cidrContains(parsed!, parseIp("2001:db8:1::1")!)).toBe(true);
    expect(cidrContains(parsed!, parseIp("2001:db9::1")!)).toBe(false);
    expect(parseIp("2001:0db8:0000:0000:0000:0000:0000:0001")?.normalized).toBe("2001:db8::1");
    expect(parseIp("::")?.normalized).toBe("::");
    expect(cidrContains(parseCidr("::/0")!, parseIp("2001:db8::1")!)).toBe(true);
  });

  it("treats IPv4-mapped IPv6 addresses and CIDRs as IPv4", () => {
    const mapped = parseIp("::ffff:192.168.1.10");
    expect(mapped?.version).toBe(4);
    expect(mapped?.normalized).toBe("192.168.1.10");
    expect(cidrContains(parseCidr("192.168.1.0/24")!, mapped!)).toBe(true);
    expect(parseCidr("::ffff:192.168.1.0/120")?.normalized).toBe("192.168.1.0/24");
  });

  it("rejects malformed addresses, prefixes and zone identifiers", () => {
    for (const value of [
      "999.1.1.1/24",
      "10.0.0.0/33",
      "2001:db8::/129",
      "10.0.0.1/abc",
      "10.0.0.1/",
      "fe80::1%eth0",
      "1.2.3.4/24/8",
      ":::1",
      "",
    ]) {
      expect(parseCidr(value), value).toBeNull();
    }
    expect(parseIp("fe80::1%eth0")).toBeNull();
  });

  it("recognizes IPv4 and IPv6 loopback only", () => {
    expect(isLoopbackAddress(parseIp("127.0.0.1")!)).toBe(true);
    expect(isLoopbackAddress(parseIp("127.10.20.30")!)).toBe(true);
    expect(isLoopbackAddress(parseIp("::1")!)).toBe(true);
    expect(isLoopbackAddress(parseIp("::ffff:127.0.0.1")!)).toBe(true);
    expect(isLoopbackAddress(parseIp("192.168.1.1")!)).toBe(false);
    expect(isLoopbackAddress(parseIp("2001:db8::1")!)).toBe(false);
  });
});

describe("trusted proxy address resolution", () => {
  it("uses the socket address when no proxy is configured", () => {
    const result = resolveClientAddress({
      socketAddress: "127.0.0.1",
      forwardedFor: "203.0.113.9",
      trustedProxies: [],
    });
    expect(result.ip).toBe("127.0.0.1");
    expect(result.source).toBe("socket");
  });

  it("ignores X-Forwarded-For from an untrusted socket", () => {
    const result = resolveClientAddress({
      socketAddress: "192.0.2.10",
      forwardedFor: "203.0.113.9",
      trustedProxies: [parseCidr("10.0.0.0/8")!],
    });
    expect(result.ip).toBe("192.0.2.10");
    expect(result.source).toBe("socket");
  });

  it("walks the X-Forwarded-For chain from the trusted proxy side", () => {
    const result = resolveClientAddress({
      socketAddress: "10.0.0.5",
      forwardedFor: "203.0.113.9, 10.0.0.4",
      trustedProxies: [parseCidr("10.0.0.0/8")!],
    });
    expect(result.ip).toBe("203.0.113.9");
    expect(result.source).toBe("x-forwarded-for");
    expect(result.chain).toEqual(["203.0.113.9", "10.0.0.4"]);
  });

  it("uses the leftmost address when the whole chain is trusted", () => {
    const result = resolveClientAddress({
      socketAddress: "10.0.0.5",
      forwardedFor: "10.0.0.1, 10.0.0.2",
      trustedProxies: [parseCidr("10.0.0.0/8")!],
    });
    expect(result.ip).toBe("10.0.0.1");
  });

  it("fails back to the socket address for a malformed forwarded header", () => {
    const result = resolveClientAddress({
      socketAddress: "10.0.0.5",
      forwardedFor: "not-an-ip",
      trustedProxies: [parseCidr("10.0.0.0/8")!],
    });
    expect(result.ip).toBe("10.0.0.5");
    expect(result.source).toBe("socket");
    expect(result.error).toBeTruthy();
  });

  it("normalizes an IPv4-mapped socket address", () => {
    const result = resolveClientAddress({
      socketAddress: "::ffff:127.0.0.1",
      forwardedFor: undefined,
      trustedProxies: [],
    });
    expect(result.ip).toBe("127.0.0.1");
  });
});

describe("network policy decisions", () => {
  const unavailable = new UnavailableGeoResolver("GEOIP_MMDB_PATH is not configured");

  it("allows everything when both policies are disabled", () => {
    const decision = evaluateNetworkPolicy({
      settings: settings(),
      ip: "203.0.113.5",
      resolver: unavailable,
      loopbackBypass: false,
    });
    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBe("disabled");
  });

  it("applies the loopback bootstrap bypass before any IP policy", () => {
    const decision = evaluateNetworkPolicy({
      settings: settings({ mode: "allowlist", cidrs: ["10.0.0.0/8"] }),
      ip: "127.0.0.1",
      resolver: unavailable,
      loopbackBypass: true,
    });
    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBe("loopback_bypass");
    expect(decision.loopbackBypassApplied).toBe(true);
  });

  it("does not bypass loopback when the operator disables the bootstrap flag", () => {
    const decision = evaluateNetworkPolicy({
      settings: settings({ mode: "allowlist", cidrs: ["10.0.0.0/8"] }),
      ip: "127.0.0.1",
      resolver: unavailable,
      loopbackBypass: false,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("ip_not_in_allowlist");
  });

  it("allows an address in the allowlist and denies one outside it", () => {
    const allowed = evaluateNetworkPolicy({
      settings: settings({ mode: "allowlist", cidrs: ["10.0.0.0/8", "2001:db8::/32"] }),
      ip: "10.4.5.6",
      resolver: unavailable,
      loopbackBypass: false,
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.reason).toBe("allowed");
    expect(allowed.matchedCidr).toBe("10.0.0.0/8");

    const denied = evaluateNetworkPolicy({
      settings: settings({ mode: "allowlist", cidrs: ["10.0.0.0/8"] }),
      ip: "203.0.113.8",
      resolver: unavailable,
      loopbackBypass: false,
    });
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe("ip_not_in_allowlist");
  });

  it("treats an empty allowlist as deny-all and an empty denylist as allow-all", () => {
    expect(
      evaluateNetworkPolicy({
        settings: settings({ mode: "allowlist", cidrs: [] }),
        ip: "203.0.113.8",
        resolver: unavailable,
        loopbackBypass: false,
      }).reason,
    ).toBe("ip_not_in_allowlist");
    expect(
      evaluateNetworkPolicy({
        settings: settings({ mode: "denylist", cidrs: [] }),
        ip: "203.0.113.8",
        resolver: unavailable,
        loopbackBypass: false,
      }).allowed,
    ).toBe(true);
  });

  it("denies an address in the denylist and allows one outside it", () => {
    const denied = evaluateNetworkPolicy({
      settings: settings({ mode: "denylist", cidrs: ["203.0.113.0/24"] }),
      ip: "203.0.113.8",
      resolver: unavailable,
      loopbackBypass: false,
    });
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe("ip_in_denylist");
    expect(denied.matchedCidr).toBe("203.0.113.0/24");

    expect(
      evaluateNetworkPolicy({
        settings: settings({ mode: "denylist", cidrs: ["203.0.113.0/24"] }),
        ip: "198.51.100.4",
        resolver: unavailable,
        loopbackBypass: false,
      }).allowed,
    ).toBe(true);
  });

  it("enforces country allow and deny policies with a resolver", () => {
    const allowed = evaluateNetworkPolicy({
      settings: settings({ countryPolicy: "allow", countryCodes: ["IR", "DE"] }),
      ip: "203.0.113.8",
      resolver: fakeResolver("IR"),
      loopbackBypass: false,
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.country).toBe("IR");

    const notAllowed = evaluateNetworkPolicy({
      settings: settings({ countryPolicy: "allow", countryCodes: ["IR"] }),
      ip: "203.0.113.8",
      resolver: fakeResolver("US"),
      loopbackBypass: false,
    });
    expect(notAllowed.allowed).toBe(false);
    expect(notAllowed.reason).toBe("country_not_allowed");

    const denied = evaluateNetworkPolicy({
      settings: settings({ countryPolicy: "deny", countryCodes: ["IR"] }),
      ip: "203.0.113.8",
      resolver: fakeResolver("IR"),
      loopbackBypass: false,
    });
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe("country_denied");

    expect(
      evaluateNetworkPolicy({
        settings: settings({ countryPolicy: "deny", countryCodes: ["IR"] }),
        ip: "203.0.113.8",
        resolver: fakeResolver("DE"),
        loopbackBypass: false,
      }).allowed,
    ).toBe(true);
  });

  it("fails closed when a country policy is enabled and the resolver cannot resolve", () => {
    const unavailableDecision = evaluateNetworkPolicy({
      settings: settings({ countryPolicy: "allow", countryCodes: ["IR"] }),
      ip: "203.0.113.8",
      resolver: unavailable,
      loopbackBypass: false,
    });
    expect(unavailableDecision.allowed).toBe(false);
    expect(unavailableDecision.reason).toBe("geo_unresolved");

    const notFoundDecision = evaluateNetworkPolicy({
      settings: settings({ countryPolicy: "deny", countryCodes: ["IR"] }),
      ip: "203.0.113.8",
      resolver: fakeResolver(null),
      loopbackBypass: false,
    });
    expect(notFoundDecision.allowed).toBe(false);
    expect(notFoundDecision.reason).toBe("geo_unresolved");
  });

  it("does not require the resolver when country policy is disabled", () => {
    const decision = evaluateNetworkPolicy({
      settings: settings({ countryPolicy: "disabled" }),
      ip: "203.0.113.8",
      resolver: unavailable,
      loopbackBypass: false,
    });
    expect(decision.allowed).toBe(true);
  });

  it("fails closed on an invalid client address while any policy is active", () => {
    const decision = evaluateNetworkPolicy({
      settings: settings({ mode: "denylist", cidrs: [] }),
      ip: "not-an-ip",
      resolver: unavailable,
      loopbackBypass: false,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("ip_invalid");
  });

  it("fails closed when stored policy data is invalid", () => {
    expect(
      evaluateNetworkPolicy({
        settings: settings({ mode: "allowlist", cidrs: ["10.0.0.0/8", "broken"] }),
        ip: "10.0.0.1",
        resolver: unavailable,
        loopbackBypass: false,
      }).reason,
    ).toBe("policy_invalid");
    expect(
      evaluateNetworkPolicy({
        settings: settings({ countryPolicy: "allow", countryCodes: ["IRN"] }),
        ip: "203.0.113.8",
        resolver: fakeResolver("IR"),
        loopbackBypass: false,
      }).reason,
    ).toBe("policy_invalid");
  });
});

describe("geo resolver plumbing", () => {
  it("defaults to an unavailable resolver with no bundled data", async () => {
    const resolver = await createGeoResolver({ mmdbPath: null });
    expect(resolver.kind).toBe("unavailable");
    expect(resolver.status().state).toBe("not_configured");
    expect(resolver.status().available).toBe(false);
    const result = resolver.lookup("203.0.113.8");
    expect(result.status).toBe("unavailable");
  });

  it("reports a configured but missing MMDB as missing instead of crashing", async () => {
    const resolver = await createGeoResolver({ mmdbPath: "C:\\does-not-exist\\netplus-test.mmdb" });
    expect(resolver.kind).toBe("unavailable");
    expect(resolver.status().state).toBe("missing");
    expect(resolver.status().available).toBe(false);
    expect(resolver.status().configured).toBe(true);
    expect(resolver.status().error).toMatch(/not found|does not exist|unavailable/i);
  });

  it("distinguishes an invalid MMDB file from a missing one", async () => {
    const directory = await mkdtemp(join(tmpdir(), "netplus-geoip-test-"));
    try {
      const invalidPath = join(directory, "invalid.mmdb");
      await writeFile(invalidPath, "this is not a MaxMind database");
      const resolver = await createGeoResolver({ mmdbPath: invalidPath });
      expect(resolver.kind).toBe("unavailable");
      expect(resolver.status().state).toBe("invalid");
      expect(resolver.status().available).toBe(false);
      expect(resolver.status().error).toBeTruthy();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("returns an unavailable lookup for the default resolver", () => {
    expect(new UnavailableGeoResolver("no database").lookup("203.0.113.8")).toEqual({
      status: "unavailable",
      reason: "no database",
    });
  });
});
