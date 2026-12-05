import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseIp } from "../lib/ip.js";

/**
 * GeoIP is optional data, never a bundled dataset. The default resolver is
 * explicitly unavailable. An operator may point GEOIP_MMDB_PATH at a licensed
 * MaxMind-format MMDB; the MIT `maxmind` reader is loaded lazily and only
 * reads that local file. No request leaves the machine and no country is
 * invented when the database is missing or invalid.
 */

export type GeoResolverKind = "unavailable" | "maxmind-mmdb";
export type GeoResolverState = "available" | "not_configured" | "missing" | "invalid";

export interface GeoResolverStatus {
  kind: GeoResolverKind;
  state: GeoResolverState;
  available: boolean;
  configured: boolean;
  databasePath: string | null;
  databaseType: string | null;
  buildEpoch: number | null;
  error: string | null;
}

export type GeoLookupResult =
  | { status: "resolved"; countryCode: string }
  | { status: "not_found" }
  | { status: "unavailable"; reason: string };

export interface GeoIpResolver {
  readonly kind: GeoResolverKind;
  status(): GeoResolverStatus;
  lookup(ip: string): GeoLookupResult;
}

export class UnavailableGeoResolver implements GeoIpResolver {
  readonly kind = "unavailable" as const;

  constructor(
    private readonly reason: string,
    private readonly state: Exclude<GeoResolverState, "available"> = "not_configured",
    private readonly configuredPath: string | null = null,
  ) {}

  status(): GeoResolverStatus {
    return {
      kind: "unavailable",
      state: this.state,
      available: false,
      configured: this.configuredPath !== null,
      databasePath: this.configuredPath,
      databaseType: null,
      buildEpoch: null,
      error: this.reason,
    };
  }

  lookup(_ip: string): GeoLookupResult {
    return { status: "unavailable", reason: this.reason };
  }
}

interface MmdbMetadata {
  databaseType?: unknown;
  buildEpoch?: unknown;
}

interface MmdbRecord {
  country?: { iso_code?: unknown; isoCode?: unknown };
}

interface MmdbReader {
  metadata?: MmdbMetadata;
  get(ip: string): MmdbRecord | null | undefined;
}

class MaxMindGeoResolver implements GeoIpResolver {
  readonly kind = "maxmind-mmdb" as const;
  private lastError: string | null = null;

  constructor(
    private readonly reader: MmdbReader,
    private readonly databasePath: string,
  ) {}

  status(): GeoResolverStatus {
    const metadata = this.reader.metadata ?? {};
    const rawEpoch = metadata.buildEpoch;
    const buildEpoch = rawEpoch instanceof Date
      ? Math.floor(rawEpoch.getTime() / 1000)
      : typeof rawEpoch === "number" && Number.isFinite(rawEpoch)
        ? rawEpoch
        : null;
    const databaseType = typeof metadata.databaseType === "string" ? metadata.databaseType : null;
    return {
      kind: "maxmind-mmdb",
      state: "available",
      available: true,
      configured: true,
      databasePath: this.databasePath,
      databaseType,
      buildEpoch,
      error: this.lastError,
    };
  }

  lookup(ip: string): GeoLookupResult {
    const parsed = parseIp(ip);
    if (!parsed) return { status: "unavailable", reason: "invalid_ip" };
    try {
      const record = this.reader.get(parsed.normalized);
      this.lastError = null;
      if (!record) return { status: "not_found" };
      const raw = record.country?.iso_code ?? record.country?.isoCode;
      if (typeof raw !== "string" || !/^[A-Za-z]{2}$/.test(raw)) return { status: "not_found" };
      return { status: "resolved", countryCode: raw.toUpperCase() };
    } catch (error) {
      this.lastError = error instanceof Error ? error.message.slice(0, 300) : "GeoIP lookup failed";
      return { status: "unavailable", reason: "lookup_failed" };
    }
  }
}

export interface CreateGeoResolverOptions {
  mmdbPath: string | null;
}

export async function createGeoResolver(options: CreateGeoResolverOptions): Promise<GeoIpResolver> {
  if (!options.mmdbPath) {
    return new UnavailableGeoResolver("GEOIP_MMDB_PATH is not configured", "not_configured");
  }
  const databasePath = resolve(options.mmdbPath);
  if (!existsSync(databasePath)) {
    return new UnavailableGeoResolver("configured GeoIP MMDB file was not found", "missing", databasePath);
  }

  try {
    // The reader is a small MIT dependency; the licensed database is the
    // operator's responsibility. An installation without data must still boot
    // and report a visible warning instead of shipping look-alike countries.
    const specifier = "maxmind";
    const loaded: unknown = await import(specifier);
    const module = loaded as {
      open?: (path: string) => Promise<MmdbReader>;
      default?: { open?: (path: string) => Promise<MmdbReader> };
    };
    const open = module.open ?? module.default?.open;
    if (typeof open !== "function") {
      return new UnavailableGeoResolver(
        "maxmind package is installed but does not export open()",
        "invalid",
        databasePath,
      );
    }
    const reader = await open(databasePath);
    return new MaxMindGeoResolver(reader, databasePath);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "unknown error";
    return new UnavailableGeoResolver(
      `GeoIP MMDB could not be opened (verify the licensed database and its metadata): ${message}`,
      "invalid",
      databasePath,
    );
  }
}
