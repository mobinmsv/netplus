import {
  cidrContains,
  isLoopbackAddress,
  normalizeCidrValues,
  parseIp,
} from "../lib/ip.js";
import type { GeoIpResolver, GeoResolverStatus } from "./geo.js";

export const NETWORK_MODES = ["disabled", "allowlist", "denylist"] as const;
export type NetworkMode = (typeof NETWORK_MODES)[number];

export const COUNTRY_POLICIES = ["disabled", "allow", "deny"] as const;
export type CountryPolicy = (typeof COUNTRY_POLICIES)[number];

export interface NetworkPolicySettings {
  mode: NetworkMode;
  cidrs: string[];
  countryPolicy: CountryPolicy;
  countryCodes: string[];
}

export const DEFAULT_NETWORK_POLICY: NetworkPolicySettings = {
  mode: "disabled",
  cidrs: [],
  countryPolicy: "disabled",
  countryCodes: [],
};

export type NetworkPolicyReason =
  | "disabled"
  | "allowed"
  | "loopback_bypass"
  | "ip_not_in_allowlist"
  | "ip_in_denylist"
  | "country_not_allowed"
  | "country_denied"
  | "geo_unresolved"
  | "ip_invalid"
  | "policy_invalid";

export interface NetworkPolicyDecision {
  allowed: boolean;
  reason: NetworkPolicyReason;
  matchedCidr: string | null;
  country: string | null;
  resolver: GeoResolverStatus;
  loopbackBypassApplied: boolean;
  invalidEntries: string[];
}

export interface EvaluateNetworkPolicyInput {
  settings: NetworkPolicySettings;
  ip: string;
  resolver: GeoIpResolver;
  /** Default-on local-console bootstrap; configurable by the operator. */
  loopbackBypass: boolean;
}

function activeIpPolicy(settings: NetworkPolicySettings): boolean {
  return settings.mode !== "disabled";
}

function activeCountryPolicy(settings: NetworkPolicySettings): boolean {
  return settings.countryPolicy !== "disabled";
}

/**
 * Pure policy decision. IP rules and country rules are independent: mode
 * controls only the CIDR list, so an operator may enable geo-only filtering.
 * Any enabled policy is fail-closed when an input cannot be evaluated.
 */
export function evaluateNetworkPolicy(input: EvaluateNetworkPolicyInput): NetworkPolicyDecision {
  const { settings, resolver, loopbackBypass } = input;
  const resolverStatus = resolver.status();
  const base = {
    matchedCidr: null,
    country: null,
    resolver: resolverStatus,
    loopbackBypassApplied: false,
    invalidEntries: [] as string[],
  };

  if (!activeIpPolicy(settings) && !activeCountryPolicy(settings)) {
    return { ...base, allowed: true, reason: "disabled" };
  }

  const address = parseIp(input.ip);
  if (!address) return { ...base, allowed: false, reason: "ip_invalid" };

  // The local console stays reachable by default even after a bad policy save.
  // This is a bootstrap/recovery guard, not a claim that loopback is trusted
  // for remote traffic; it can be disabled with an explicit environment flag.
  if (loopbackBypass && isLoopbackAddress(address)) {
    return { ...base, allowed: true, reason: "loopback_bypass", loopbackBypassApplied: true };
  }

  let matchedCidr: string | null = null;
  if (activeIpPolicy(settings)) {
    const normalized = normalizeCidrValues(settings.cidrs);
    if (normalized.invalid.length > 0) {
      return { ...base, allowed: false, reason: "policy_invalid", invalidEntries: normalized.invalid };
    }
    const match = normalized.cidrs.find((cidr) => cidrContains(cidr, address));
    if (settings.mode === "allowlist" && !match) {
      return { ...base, allowed: false, reason: "ip_not_in_allowlist" };
    }
    if (settings.mode === "denylist" && match) {
      return { ...base, allowed: false, reason: "ip_in_denylist", matchedCidr: match.normalized };
    }
    matchedCidr = match?.normalized ?? null;
  }

  if (!activeCountryPolicy(settings)) {
    return { ...base, allowed: true, reason: "allowed", matchedCidr };
  }

  const countryCodes = settings.countryCodes.map((code) => code.trim().toUpperCase());
  const invalidCountry = countryCodes.find((code) => !/^[A-Z]{2}$/.test(code));
  if (invalidCountry !== undefined || countryCodes.length > 250) {
    return {
      ...base,
      allowed: false,
      reason: "policy_invalid",
      matchedCidr,
      invalidEntries: invalidCountry !== undefined ? [invalidCountry] : ["country code list is too long"],
    };
  }

  const lookup = resolver.lookup(address.normalized);
  if (lookup.status !== "resolved") {
    return { ...base, allowed: false, reason: "geo_unresolved", matchedCidr };
  }
  const country = lookup.countryCode.toUpperCase();
  if (settings.countryPolicy === "allow") {
    return countryCodes.includes(country)
      ? { ...base, allowed: true, reason: "allowed", matchedCidr, country }
      : { ...base, allowed: false, reason: "country_not_allowed", matchedCidr, country };
  }
  return countryCodes.includes(country)
    ? { ...base, allowed: false, reason: "country_denied", matchedCidr, country }
    : { ...base, allowed: true, reason: "allowed", matchedCidr, country };
}

export function needsGeoResolver(settings: NetworkPolicySettings): boolean {
  return activeCountryPolicy(settings);
}
