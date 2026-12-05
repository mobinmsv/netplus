/**
 * NetPlus GeoIP database updater.
 *
 * Two licensed, real-data sources are supported:
 *   - DB-IP Lite (CC BY 4.0, monthly), default. The public download page
 *     publishes a SHA-1 of the decompressed MMDB; the script scrapes that
 *     checksum, downloads the .mmdb.gz, verifies the checksum and writes an
 *     attribution/version metadata file.
 *   - MaxMind GeoLite2 Country (operator's MaxMind account/licence), optional.
 *     The script downloads the tar.gz with the operator's key, verifies the
 *     published .sha256 when available, extracts the MMDB and keeps the
 *     licence/attribution.
 *
 * The script never ships or invents country data. It only writes a real MMDB
 * supplied by the provider. The default destination is ignored by git:
 *   Windows: %ProgramData%\NetPlus\geoip
 *   Other:   <repo>/.data/geoip
 *
 * Run with:
 *   npx tsx scripts/geoip/update-geoip.ts --provider dbip --accept-license
 *   npx tsx scripts/geoip/update-geoip.ts --provider maxmind --accept-license
 *     (MAXMIND_LICENSE_KEY must be set; never pass the key on the command line)
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

const MMDB_MARKER = Buffer.concat([
  Buffer.from([0xab, 0xcd, 0xef]),
  Buffer.from("MaxMind.com", "ascii"),
]);
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 600 * 1024 * 1024;
const USER_AGENT = "NetPlus-GeoIP-Updater/1.0 (+https://github.com/netplus)";

export interface DbIpDownloadPage {
  format: "MMDB";
  release: string | null;
  sha1: string | null;
  downloadUrl: string;
}

export interface TarEntry {
  name: string;
  size: number;
  type: string;
  data: Buffer;
}

export interface UpdateOptions {
  provider: "dbip" | "maxmind";
  directory: string;
  month?: string;
  expectedSha1?: string;
  expectedSha256?: string;
  licenseKey?: string;
  acceptLicense: boolean;
  force: boolean;
}

export function sha1Hex(buffer: Buffer): string {
  return createHash("sha1").update(buffer).digest("hex");
}

export function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export function isMmdbBuffer(buffer: Buffer): boolean {
  if (buffer.length < MMDB_MARKER.length) return false;
  const windowStart = Math.max(0, buffer.length - 131_072);
  return buffer.indexOf(MMDB_MARKER, windowStart) >= 0;
}

export function buildDbIpUrl(month: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error(`Invalid DB-IP month: ${month}`);
  return `https://download.db-ip.com/free/dbip-country-lite-${month}.mmdb.gz`;
}

export function buildDbIpPageUrl(): string {
  return "https://db-ip.com/db/download/ip-to-country-lite";
}

function assertDbIpDownloadUrl(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== "https:" || !["download.db-ip.com", "db-ip.com"].includes(url.hostname)) {
    throw new Error(`Refusing unexpected DB-IP download host: ${url.hostname}`);
  }
  return url.toString();
}

export function buildMaxMindUrl(licenseKey: string, suffix = "tar.gz"): string {
  const url = new URL("https://download.maxmind.com/app/geoip_download");
  url.searchParams.set("edition_id", "GeoLite2-Country");
  url.searchParams.set("license_key", licenseKey);
  url.searchParams.set("suffix", suffix);
  return url.toString();
}

export function redactDownloadUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.searchParams.has("license_key")) url.searchParams.set("license_key", "REDACTED");
    return url.toString();
  } catch {
    return raw.replace(/license_key=[^&]+/gi, "license_key=REDACTED");
  }
}

export function parseMaxMindChecksum(text: string): string | null {
  const value = text.trim();
  return /^[a-f0-9]{64}$/i.test(value) ? value.toLowerCase() : null;
}

export function parseDbIpDownloadPage(html: string): DbIpDownloadPage | null {
  const mmdbIndex = html.indexOf("<dd>MMDB</dd>");
  if (mmdbIndex < 0) return null;
  const nextCard = html.indexOf("<dd>Format</dd>", mmdbIndex + 1);
  const card = html.slice(mmdbIndex, nextCard > 0 ? nextCard : mmdbIndex + 8_000);
  const sha1 = card.match(/SHA1SUM<\/dt>\s*<dd[^>]*>([0-9a-f]{40})<\/dd>/i)?.[1]?.toLowerCase() ?? null;
  const downloadUrl = card.match(/href=['"]([^'"]+\.mmdb\.gz)['"]/i)?.[1] ?? null;
  if (!downloadUrl) return null;
  const release = card.match(/<dt>Release<\/dt>\s*<dd>([^<]+)<\/dd>/i)?.[1]?.trim() ?? null;
  return { format: "MMDB", release, sha1, downloadUrl };
}

/**
 * Minimal ustar reader for MaxMind's single-directory tar.gz. It understands
 * regular files, GNU long names ('L') and pax path headers ('x'); no
 * filesystem extraction is performed. Unknown/unsupported entries are
 * skipped. The archive is already checksum-verified before this runs.
 */
export function readTarEntries(buffer: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let pendingName: string | null = null;

  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;

    const rawName = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const sizeText = header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim();
    const size = Number.parseInt(sizeText, 8);
    if (!Number.isFinite(size) || size < 0 || size > MAX_EXTRACTED_BYTES) {
      throw new Error(`Invalid tar entry size for ${rawName || "<unnamed>"}`);
    }
    const type = String.fromCharCode(header[156] || 0x30);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > buffer.length) throw new Error("Truncated tar archive");
    const data = buffer.subarray(dataStart, dataEnd);
    const nextOffset = dataStart + Math.ceil(size / 512) * 512;

    if (type === "L") {
      pendingName = data.toString("utf8").replace(/\0+$/, "");
      offset = nextOffset;
      continue;
    }
    if (type === "x") {
      const path = data.toString("utf8").match(/(?:^|\n)\d+ path=([^\n]+)\n/)?.[1];
      if (path) pendingName = path;
      offset = nextOffset;
      continue;
    }
    if (type !== "0" && type !== "\0") {
      offset = nextOffset;
      continue;
    }

    let name = rawName;
    if (pendingName) {
      name = pendingName;
      pendingName = null;
    }
    if (prefix && !name.startsWith(`${prefix}/`)) name = `${prefix}/${name}`;
    entries.push({ name, size, type: type === "\0" ? "0" : type, data });
    offset = nextOffset;
  }
  return entries;
}

export function defaultGeoIpDir(
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): string {
  if (env.GEOIP_DIR) return env.GEOIP_DIR;
  if (platform === "win32") {
    const base = env.ProgramData || "C:\\ProgramData";
    return join(base, "NetPlus", "geoip");
  }
  return join(cwd, ".data", "geoip");
}

export function monthCandidates(month?: string): string[] {
  if (month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error(`Invalid month ${month}; use YYYY-MM`);
    return [month];
  }
  const now = new Date();
  const values: string[] = [];
  for (let index = 0; index < 3; index++) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1));
    values.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return values;
}

async function fetchBuffer(url: string, headers: Record<string, string> = {}): Promise<Buffer> {
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT, ...headers },
    redirect: "follow",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText} for ${redactDownloadUrl(url)}`);
  }
  const contentLength = Number(response.headers.get("content-length") ?? "0");
  if (contentLength > MAX_DOWNLOAD_BYTES) throw new Error(`Download is larger than ${MAX_DOWNLOAD_BYTES} bytes`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_DOWNLOAD_BYTES) throw new Error(`Download is larger than ${MAX_DOWNLOAD_BYTES} bytes`);
  return buffer;
}

async function writeAtomic(directory: string, filename: string, data: Buffer): Promise<string> {
  await mkdir(directory, { recursive: true });
  const destination = join(directory, filename);
  const temporary = join(directory, `.${filename}.${process.pid}.${Date.now()}.tmp`);
  await writeFile(temporary, data);
  await rm(destination, { force: true });
  await rename(temporary, destination);
  return destination;
}

interface Metadata {
  provider: "dbip" | "maxmind";
  databaseFile: string;
  databasePath: string;
  release: string | null;
  downloadedAt: string;
  sourceUrl: string;
  checksum: { algorithm: "sha1" | "sha256"; value: string; verified: boolean; source: "published" | "operator" | "none" };
  license: string;
  licenseUrl: string;
  attribution: string;
  updateCadence: string;
  databaseType?: string | null;
}

const DBIP_ATTRIBUTION =
  "IP Geolocation by DB-IP (https://db-ip.com)\n" +
  "This product includes IP to Country Lite data created by DB-IP.com, " +
  "licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).\n";

const MAXMIND_ATTRIBUTION =
  "This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com.\n" +
  "GeoLite2 Country is distributed under the MaxMind GeoLite2 End User License Agreement " +
  "and CC BY-SA 4.0; see https://www.maxmind.com/en/geolite2/eula.\n";

function metadataJson(metadata: Metadata): Buffer {
  return Buffer.from(`${JSON.stringify(metadata, null, 2)}\n`, "utf8");
}

function assertLicense(options: UpdateOptions): void {
  if (options.acceptLicense) return;
  throw new Error(
    "Licence acknowledgement required. Re-run with --accept-license after reading the provider terms: " +
      (options.provider === "dbip"
        ? "DB-IP Lite is CC BY 4.0 and requires attribution to DB-IP.com."
        : "GeoLite2 is distributed under the MaxMind EULA / CC BY-SA 4.0."),
  );
}

async function updateDbIp(options: UpdateOptions): Promise<Metadata> {
  assertLicense(options);
  const months = monthCandidates(options.month);
  let page: DbIpDownloadPage | null = null;
  try {
    page = parseDbIpDownloadPage((await fetchBuffer(buildDbIpPageUrl())).toString("utf8"));
  } catch (error) {
    console.warn(`[geoip] publisher page unavailable; published SHA-1 could not be fetched: ${(error as Error).message}`);
  }

  let lastError: Error | null = null;
  for (const month of months) {
    const url = assertDbIpDownloadUrl(buildDbIpUrl(month));
    try {
      const compressed = await fetchBuffer(url);
      let mmdb: Buffer;
      try {
        mmdb = gunzipSync(compressed, { maxOutputLength: MAX_EXTRACTED_BYTES });
      } catch {
        mmdb = compressed;
      }
      if (!isMmdbBuffer(mmdb)) throw new Error("Downloaded file does not contain a MaxMind MMDB marker");

      const publishedMatches = page?.downloadUrl === url ? page.sha1 : null;
      const expected = options.expectedSha1?.toLowerCase() ?? publishedMatches;
      const checksumSource = options.expectedSha1 ? "operator" : publishedMatches ? "published" : "none";
      const actualSha1 = sha1Hex(mmdb);
      let verified = false;
      if (expected) {
        if (actualSha1 !== expected.toLowerCase()) {
          throw new Error(`SHA-1 mismatch for ${basename(url)}: expected ${expected}, got ${actualSha1}`);
        }
        verified = true;
      } else {
        console.warn(`[geoip] no published SHA-1 matched ${url}; use --sha1 to verify manually`);
      }

      const filename = `dbip-country-lite-${month}.mmdb`;
      const metadata: Metadata = {
        provider: "dbip",
        databaseFile: filename,
        databasePath: join(options.directory, filename),
        release: page?.release && page.downloadUrl === url ? page.release : month,
        downloadedAt: new Date().toISOString(),
        sourceUrl: url,
        checksum: { algorithm: "sha1", value: actualSha1, verified, source: checksumSource },
        license: "CC BY 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
        attribution: DBIP_ATTRIBUTION.trim(),
        updateCadence: "monthly (DB-IP Lite is released at the start of each month)",
        databaseType: "DBIP-Country-Lite",
      };
      if (!options.force && existsSync(metadata.databasePath)) {
        console.log(`[geoip] ${filename} already exists; use --force to replace it (metadata and database were left unchanged)`);
      } else {
        await writeAtomic(options.directory, filename, mmdb);
        await writeAtomic(options.directory, "ATTRIBUTION.txt", Buffer.from(DBIP_ATTRIBUTION, "utf8"));
        await writeAtomic(options.directory, "geoip.metadata.json", metadataJson(metadata));
      }
      return metadata;
    } catch (error) {
      lastError = error as Error;
      // A missing current-month file is common on the first day; try the
      // previous month rather than inventing data or silently disabling geo.
      if (!/HTTP 404/.test(lastError.message) || month === months[months.length - 1]) throw lastError;
      console.warn(`[geoip] ${url} is not published yet; trying the previous month`);
    }
  }
  throw lastError ?? new Error("No DB-IP release could be downloaded");
}

async function updateMaxMind(options: UpdateOptions): Promise<Metadata> {
  assertLicense(options);
  const licenseKey = options.licenseKey ?? process.env.MAXMIND_LICENSE_KEY;
  if (!licenseKey) {
    throw new Error("MAXMIND_LICENSE_KEY is not set. Do not pass the key on the command line; use the environment.");
  }
  const url = buildMaxMindUrl(licenseKey, "tar.gz");
  const checksumUrl = buildMaxMindUrl(licenseKey, "tar.gz.sha256");
  const archive = await fetchBuffer(url);

  let expected = options.expectedSha256;
  let checksumSource: Metadata["checksum"]["source"] = options.expectedSha256 ? "operator" : "none";
  if (!expected) {
    try {
      const published = parseMaxMindChecksum((await fetchBuffer(checksumUrl)).toString("utf8"));
      if (published) {
        expected = published;
        checksumSource = "published";
      }
    } catch (error) {
      console.warn(`[geoip] MaxMind SHA-256 endpoint unavailable: ${(error as Error).message}`);
    }
  }
  const actualArchiveSha256 = sha256Hex(archive);
  let verified = false;
  if (expected) {
    if (actualArchiveSha256 !== expected.toLowerCase()) {
      throw new Error(`SHA-256 mismatch for MaxMind archive: expected ${expected}, got ${actualArchiveSha256}`);
    }
    verified = true;
  } else {
    console.warn("[geoip] no MaxMind SHA-256 was supplied or published; TLS and the MMDB marker were checked only");
  }

  const tar = gunzipSync(archive, { maxOutputLength: MAX_EXTRACTED_BYTES });
  const entries = readTarEntries(tar);
  const mmdbEntry = entries.find((entry) => entry.name.toLowerCase().endsWith(".mmdb"));
  if (!mmdbEntry || !isMmdbBuffer(mmdbEntry.data)) {
    throw new Error("MaxMind archive did not contain a valid MMDB file");
  }
  const licenceEntry = entries.find((entry) => /(?:^|\/)(LICENSE|COPYRIGHT)\.txt$/i.test(entry.name));
  const filename = "GeoLite2-Country.mmdb";
  const release = mmdbEntry.name.match(/GeoLite2-Country_(\d{8})/)?.[1] ?? null;
  const metadata: Metadata = {
    provider: "maxmind",
    databaseFile: filename,
    databasePath: join(options.directory, filename),
    release,
    downloadedAt: new Date().toISOString(),
    sourceUrl: redactDownloadUrl(url),
    checksum: { algorithm: "sha256", value: actualArchiveSha256, verified, source: checksumSource },
    license: "MaxMind GeoLite2 EULA / CC BY-SA 4.0",
    licenseUrl: "https://www.maxmind.com/en/geolite2/eula",
    attribution: MAXMIND_ATTRIBUTION.trim(),
    updateCadence: "twice weekly (GeoLite2 Country: Tuesday and Friday)",
    databaseType: "GeoLite2-Country",
  };
  if (!options.force && existsSync(metadata.databasePath)) {
    console.log(`[geoip] ${filename} already exists; use --force to replace it (metadata and database were left unchanged)`);
  } else {
    await writeAtomic(options.directory, filename, Buffer.from(mmdbEntry.data));
    await writeAtomic(options.directory, "ATTRIBUTION.txt", Buffer.from(MAXMIND_ATTRIBUTION, "utf8"));
    if (licenceEntry) {
      await writeAtomic(options.directory, "MAXMIND-LICENSE.txt", Buffer.from(licenceEntry.data));
    }
    await writeAtomic(options.directory, "geoip.metadata.json", metadataJson(metadata));
  }
  return metadata;
}

function usage(): string {
  return [
    "Usage: npx tsx scripts/geoip/update-geoip.ts [options]",
    "",
    "  --provider dbip|maxmind   Data source (default: dbip)",
    "  --dir <path>              Destination (default: %ProgramData%\\NetPlus\\geoip or .data/geoip)",
    "  --month YYYY-MM           DB-IP release month (default: current, then previous)",
    "  --sha1 <hex>              Expected SHA-1 of the decompressed DB-IP MMDB",
    "  --sha256 <hex>            Expected SHA-256 of the MaxMind tar.gz",
    "  --force                   Replace an existing database file",
    "  --accept-license          Confirm you accept the provider licence/terms",
    "  --help                    Show this help",
    "",
    "MaxMind key: set MAXMIND_LICENSE_KEY in the environment (never on the command line).",
    "Set GEOIP_MMDB_PATH to the printed database path and restart the API.",
  ].join("\n");
}

function parseArgs(argv: string[]): { options: UpdateOptions | null; help: boolean } {
  let provider: UpdateOptions["provider"] = "dbip";
  let directory = defaultGeoIpDir();
  let month: string | undefined;
  let expectedSha1: string | undefined;
  let expectedSha256: string | undefined;
  let acceptLicense = false;
  let force = false;
  let help = false;

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg === "--provider") {
      const value = argv[++index];
      if (value !== "dbip" && value !== "maxmind") throw new Error("--provider must be dbip or maxmind");
      provider = value;
    } else if (arg === "--dir") {
      const value = argv[++index];
      if (!value) throw new Error("--dir requires a path");
      directory = resolve(value);
    } else if (arg === "--month") {
      month = argv[++index];
    } else if (arg === "--sha1") {
      expectedSha1 = argv[++index];
    } else if (arg === "--sha256") {
      expectedSha256 = argv[++index];
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--accept-license") {
      acceptLicense = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    help,
    options: {
      provider,
      directory,
      ...(month ? { month } : {}),
      ...(expectedSha1 ? { expectedSha1 } : {}),
      ...(expectedSha256 ? { expectedSha256 } : {}),
      licenseKey: process.env.MAXMIND_LICENSE_KEY,
      acceptLicense,
      force,
    },
  };
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const { options, help } = parseArgs(argv);
  if (help || !options) {
    console.log(usage());
    return 0;
  }
  console.log(`[geoip] provider=${options.provider} directory=${options.directory}`);
  const metadata = options.provider === "dbip" ? await updateDbIp(options) : await updateMaxMind(options);
  console.log(`[geoip] database: ${metadata.databasePath}`);
  console.log(`[geoip] checksum: ${metadata.checksum.algorithm} ${metadata.checksum.value} (${metadata.checksum.verified ? "verified" : "unverified"})`);
  console.log(`[geoip] metadata: ${join(options.directory, "geoip.metadata.json")}`);
  console.log(`[geoip] set GEOIP_MMDB_PATH=${metadata.databasePath} and restart the API`);
  console.log(`[geoip] attribution: ${metadata.attribution.split("\n")[0]}`);
  return 0;
}

const invokedPath = (process.argv[1] ?? "").replaceAll("\\", "/");
if (/(^|\/)update-geoip\.(?:ts|js|mjs)$/.test(invokedPath)) {
  void main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(`[geoip] FAILED: ${(error as Error).message}`);
      process.exitCode = 1;
    });
}
