import { isIP } from "node:net";

/**
 * Small, dependency-free IPv4/IPv6 address and CIDR toolkit used by the
 * network access policy and the trusted-proxy resolver. It deliberately does
 * not accept hostnames, ports, zone identifiers or whitespace inside an
 * address: policy and proxy trust must be unambiguous.
 */

export type IpVersion = 4 | 6;

export interface ParsedIp {
  version: IpVersion;
  bytes: Uint8Array;
  /** Canonical lowercase form; IPv4-mapped IPv6 is collapsed to IPv4. */
  normalized: string;
}

export interface ParsedCidr {
  version: IpVersion;
  bytes: Uint8Array;
  prefix: number;
  /** Network address + prefix, e.g. 10.0.0.0/8 or 2001:db8::/32. */
  normalized: string;
  source: string;
}

export interface ClientAddress {
  ip: string;
  source: "socket" | "x-forwarded-for";
  chain?: string[];
  error?: string;
}

export interface ResolveClientAddressInput {
  socketAddress: string | undefined;
  forwardedFor: string | undefined;
  trustedProxies: readonly ParsedCidr[];
}

const MAX_FORWARDED_HOPS = 32;

function parseIpv4(value: string): Uint8Array | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const bytes = new Uint8Array(4);
  for (let index = 0; index < 4; index++) {
    const part = parts[index]!;
    if (!/^\d{1,3}$/.test(part)) return null;
    // Leading zeros are ambiguous (octal in some parsers) and never emitted
    // by a real socket / proxy, so reject them instead of guessing.
    if (part.length > 1 && part.startsWith("0")) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    bytes[index] = octet;
  }
  return bytes;
}

function parseIpv6(value: string): Uint8Array | null {
  if (!value.includes(":") || value.includes("%")) return null;

  let candidate = value;
  if (candidate.includes(".")) {
    const lastColon = candidate.lastIndexOf(":");
    if (lastColon < 0) return null;
    const head = candidate.slice(0, lastColon);
    const ipv4 = parseIpv4(candidate.slice(lastColon + 1));
    if (!ipv4) return null;
    const high = ((ipv4[0]! << 8) | ipv4[1]!).toString(16);
    const low = ((ipv4[2]! << 8) | ipv4[3]!).toString(16);
    // `head` may end with ':' (the second colon of '::'); adding one more
    // preserves the double colon, otherwise it forms the required separator.
    candidate = `${head}:${high}:${low}`;
  }

  const firstDoubleColon = candidate.indexOf("::");
  if (firstDoubleColon >= 0 && candidate.indexOf("::", firstDoubleColon + 2) >= 0) return null;

  let groups: string[];
  if (firstDoubleColon >= 0) {
    const leftPart = candidate.slice(0, firstDoubleColon);
    const rightPart = candidate.slice(firstDoubleColon + 2);
    const left = leftPart ? leftPart.split(":") : [];
    const right = rightPart ? rightPart.split(":") : [];
    if (left.some((group) => group === "") || right.some((group) => group === "")) return null;
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...Array.from({ length: missing }, () => "0"), ...right];
  } else {
    groups = candidate.split(":");
    if (groups.length !== 8) return null;
  }

  const bytes = new Uint8Array(16);
  for (let index = 0; index < 8; index++) {
    const group = groups[index]!;
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    const word = Number.parseInt(group, 16);
    bytes[index * 2] = (word >> 8) & 0xff;
    bytes[index * 2 + 1] = word & 0xff;
  }

  // ::ffff:a.b.c.d is a compatibility form for an IPv4 peer. Treat it as
  // IPv4 so an IPv4 CIDR, policy and audit trail all agree.
  const mapped =
    bytes[0] === 0 &&
    bytes[1] === 0 &&
    bytes[2] === 0 &&
    bytes[3] === 0 &&
    bytes[4] === 0 &&
    bytes[5] === 0 &&
    bytes[6] === 0 &&
    bytes[7] === 0 &&
    bytes[8] === 0 &&
    bytes[9] === 0 &&
    bytes[10] === 0xff &&
    bytes[11] === 0xff;
  return mapped ? bytes.slice(12) : bytes;
}

function formatIpv4(bytes: Uint8Array): string {
  return `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
}

function formatIpv6(bytes: Uint8Array): string {
  const groups: number[] = [];
  for (let index = 0; index < 8; index++) {
    groups.push((bytes[index * 2]! << 8) | bytes[index * 2 + 1]!);
  }

  let bestStart = -1;
  let bestLength = 0;
  for (let index = 0; index < 8; ) {
    if (groups[index] !== 0) {
      index++;
      continue;
    }
    let end = index;
    while (end < 8 && groups[end] === 0) end++;
    const length = end - index;
    if (length >= 2 && length > bestLength) {
      bestStart = index;
      bestLength = length;
    }
    index = end;
  }

  const hex = groups.map((group) => group.toString(16));
  if (bestStart < 0) return hex.join(":");
  const left = hex.slice(0, bestStart).join(":");
  const right = hex.slice(bestStart + bestLength).join(":");
  return `${left}::${right}`;
}

export function parseIp(raw: string): ParsedIp | null {
  let value = raw.trim();
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  if (!value || value.includes("%")) return null;

  const kind = isIP(value);
  if (kind === 4) {
    const bytes = parseIpv4(value);
    return bytes ? { version: 4, bytes, normalized: formatIpv4(bytes) } : null;
  }
  if (kind === 6) {
    const bytes = parseIpv6(value);
    if (!bytes) return null;
    if (bytes.length === 4) return { version: 4, bytes, normalized: formatIpv4(bytes) };
    return { version: 6, bytes, normalized: formatIpv6(bytes) };
  }
  return null;
}

export function parseCidr(raw: string): ParsedCidr | null {
  const source = raw.trim();
  if (!source || source.length > 80) return null;
  const slash = source.indexOf("/");
  if (slash >= 0 && source.indexOf("/", slash + 1) >= 0) return null;
  const addressPart = slash >= 0 ? source.slice(0, slash) : source;
  const prefixPart = slash >= 0 ? source.slice(slash + 1) : null;
  if (prefixPart !== null && !/^\d{1,3}$/.test(prefixPart)) return null;

  const address = parseIp(addressPart);
  if (!address) return null;

  let prefix = prefixPart === null ? (address.version === 4 ? 32 : 128) : Number(prefixPart);
  // Accept the dotted mapped form ::ffff:192.168.1.0/120 as 192.168.1.0/24.
  if (address.version === 4 && addressPart.includes(":") && prefixPart !== null) {
    if (prefix < 96 || prefix > 128) return null;
    prefix -= 96;
  }
  const maxPrefix = address.version === 4 ? 32 : 128;
  if (prefix < 0 || prefix > maxPrefix) return null;

  const bytes = address.bytes.slice();
  for (let index = 0; index < bytes.length; index++) {
    const prefixBitsInByte = prefix - index * 8;
    if (prefixBitsInByte <= 0) bytes[index] = 0;
    else if (prefixBitsInByte < 8) bytes[index] = bytes[index]! & ((0xff << (8 - prefixBitsInByte)) & 0xff);
  }

  const network = address.version === 4 ? formatIpv4(bytes) : formatIpv6(bytes);
  return { version: address.version, bytes, prefix, normalized: `${network}/${prefix}`, source };
}

export function normalizeIp(raw: string): string | null {
  return parseIp(raw)?.normalized ?? null;
}

export function cidrContains(cidr: ParsedCidr, address: ParsedIp): boolean {
  if (cidr.version !== address.version) return false;
  const fullBytes = Math.floor(cidr.prefix / 8);
  for (let index = 0; index < fullBytes; index++) {
    if (cidr.bytes[index] !== address.bytes[index]) return false;
  }
  const remainingBits = cidr.prefix % 8;
  if (remainingBits === 0) return true;
  const mask = (0xff << (8 - remainingBits)) & 0xff;
  return (cidr.bytes[fullBytes]! & mask) === (address.bytes[fullBytes]! & mask);
}

export function isLoopbackAddress(address: ParsedIp): boolean {
  if (address.version === 4) return address.bytes[0] === 127;
  if (address.bytes.length !== 16) return false;
  for (let index = 0; index < 15; index++) {
    if (address.bytes[index] !== 0) return false;
  }
  return address.bytes[15] === 1;
}

export function isLoopbackIp(raw: string): boolean {
  const parsed = parseIp(raw);
  return parsed ? isLoopbackAddress(parsed) : false;
}

/**
 * Resolves the actual peer address. X-Forwarded-For is only consulted when
 * the TCP peer is one of the configured trusted proxies; the chain is walked
 * from the right (the nearest proxy) to the left. A malformed or oversized
 * header is ignored and the socket address is used instead.
 */
export function resolveClientAddress(input: ResolveClientAddressInput): ClientAddress {
  const socket = parseIp(input.socketAddress ?? "");
  if (!socket) {
    return { ip: (input.socketAddress ?? "").trim(), source: "socket", error: "invalid_socket_address" };
  }
  const trusted = input.trustedProxies;
  if (trusted.length === 0 || !trusted.some((cidr) => cidrContains(cidr, socket))) {
    return { ip: socket.normalized, source: "socket" };
  }
  const raw = input.forwardedFor?.trim();
  if (!raw) return { ip: socket.normalized, source: "socket" };

  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > MAX_FORWARDED_HOPS) {
    return { ip: socket.normalized, source: "socket", error: "invalid_forwarded_chain" };
  }
  const parsed: ParsedIp[] = [];
  for (const part of parts) {
    const address = parseIp(part);
    if (!address) return { ip: socket.normalized, source: "socket", error: "invalid_forwarded_address" };
    parsed.push(address);
  }

  let client = parsed[0]!;
  for (let index = parsed.length - 1; index >= 0; index--) {
    const candidate = parsed[index]!;
    if (!trusted.some((cidr) => cidrContains(cidr, candidate))) {
      client = candidate;
      break;
    }
  }
  return {
    ip: client.normalized,
    source: "x-forwarded-for",
    chain: parsed.map((address) => address.normalized),
  };
}

/** Validates a comma-separated trusted-proxy list; throws on any invalid entry. */
export function parseTrustedProxyList(raw: string | undefined, max = 64): ParsedCidr[] {
  const entries = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length > max) throw new Error(`TRUSTED_PROXIES must contain at most ${max} entries`);
  return entries.map((entry) => {
    const parsed = parseCidr(entry);
    if (!parsed) throw new Error(`TRUSTED_PROXIES contains an invalid CIDR: ${entry}`);
    return parsed;
  });
}

export function normalizeCidrValues(values: readonly string[], max = 200): {
  cidrs: ParsedCidr[];
  normalized: string[];
  invalid: string[];
} {
  const invalid: string[] = [];
  const cidrs: ParsedCidr[] = [];
  const seen = new Set<string>();
  for (const value of values.slice(0, max)) {
    const parsed = parseCidr(value);
    if (!parsed) {
      invalid.push(value);
      continue;
    }
    if (seen.has(parsed.normalized)) continue;
    seen.add(parsed.normalized);
    cidrs.push(parsed);
  }
  if (values.length > max) invalid.push(`more than ${max} entries`);
  return { cidrs, normalized: cidrs.map((cidr) => cidr.normalized), invalid };
}
