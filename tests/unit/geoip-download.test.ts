import { describe, expect, it } from "vitest";
import {
  buildDbIpUrl,
  buildMaxMindUrl,
  defaultGeoIpDir,
  isMmdbBuffer,
  parseDbIpDownloadPage,
  parseMaxMindChecksum,
  readTarEntries,
  redactDownloadUrl,
  sha1Hex,
  sha256Hex,
} from "../../scripts/geoip/update-geoip.js";

const DBIP_FIXTURE = `
<div class="col-6"><div class="card"><dl class="card-body">
  <dt>Format</dt><dd>CSV</dd>
  <dt>Release</dt><dd>December 2026</dd>
  <dt>SHA1SUM</dt><dd class="small">54e57bdfda449e0be2dc91c3331e1a6aa6f5d7ac</dd>
</dl><a href='https://download.db-ip.com/free/dbip-country-lite-2026-12.csv.gz'>CSV</a></div></div>
<div class="col-6"><div class="card"><dl class="card-body">
  <dt>Format</dt><dd>MMDB</dd>
  <dt>Release</dt><dd>December 2026</dd>
  <dt>SHA1SUM</dt><dd class="small">4b021e5c70e810a04ef3eee0eafe85b4b232dd9c</dd>
</dl><a href='https://download.db-ip.com/free/dbip-country-lite-2026-12.mmdb.gz'>MMDB</a></div></div>
`;

function tarHeader(name: string, size: number): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, 100, "utf8");
  header.write(size.toString(8).padStart(11, "0"), 124, 12, "ascii");
  header.write("0000000", 148, 8, "ascii");
  header.write("0", 156, 1, "ascii");
  header.write("ustar", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(checksum.toString(8).padStart(6, "0"), 148, 6, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

describe("geoip downloader helpers", () => {
  it("finds the MMDB card checksum instead of the CSV checksum", () => {
    const page = parseDbIpDownloadPage(DBIP_FIXTURE);
    expect(page).not.toBeNull();
    expect(page?.format).toBe("MMDB");
    expect(page?.release).toBe("December 2026");
    expect(page?.sha1).toBe("4b021e5c70e810a04ef3eee0eafe85b4b232dd9c");
    expect(page?.downloadUrl).toBe("https://download.db-ip.com/free/dbip-country-lite-2026-12.mmdb.gz");
  });

  it("returns null when the MMDB card is absent", () => {
    expect(parseDbIpDownloadPage(DBIP_FIXTURE.replace("<dd>MMDB</dd>", "<dd>CSV</dd>"))).toBeNull();
  });

  it("recognizes the MaxMind metadata marker near the end of a file", () => {
    const marker = Buffer.from([0xab, 0xcd, 0xef, 0x4d, 0x61, 0x78, 0x4d, 0x69, 0x6e, 0x64, 0x2e, 0x63, 0x6f, 0x6d]);
    const valid = Buffer.concat([Buffer.alloc(2000, 1), marker, Buffer.alloc(10, 2)]);
    expect(isMmdbBuffer(valid)).toBe(true);
    expect(isMmdbBuffer(Buffer.alloc(4096, 7))).toBe(false);
    expect(isMmdbBuffer(Buffer.from("MaxMind.com"))).toBe(false);
  });

  it("extracts an MMDB entry from a tar.gz-style tar buffer", () => {
    const payload = Buffer.concat([Buffer.from("test-mmdb"), Buffer.from([0xab, 0xcd, 0xef])]);
    const tar = Buffer.concat([
      tarHeader("GeoLite2-Country_20261201/GeoLite2-Country.mmdb", payload.length),
      payload,
      Buffer.alloc((512 - (payload.length % 512)) % 512, 0),
      Buffer.alloc(1024, 0),
    ]);
    const entries = readTarEntries(tar);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.name).toBe("GeoLite2-Country_20261201/GeoLite2-Country.mmdb");
    expect(entries[0]?.data.equals(payload)).toBe(true);
  });

  it("builds provider URLs without leaking a license key through redaction", () => {
    expect(buildDbIpUrl("2026-12")).toBe("https://download.db-ip.com/free/dbip-country-lite-2026-12.mmdb.gz");
    const maxmind = buildMaxMindUrl("SECRET-LICENSE", "tar.gz");
    expect(maxmind).toContain("edition_id=GeoLite2-Country");
    expect(redactDownloadUrl(maxmind)).not.toContain("SECRET-LICENSE");
    expect(redactDownloadUrl(maxmind)).toContain("license_key=REDACTED");
  });

  it("accepts a published SHA-256 and rejects malformed checksum text", () => {
    expect(parseMaxMindChecksum("  " + "a".repeat(64) + "  \n")).toBe("a".repeat(64));
    expect(parseMaxMindChecksum("a".repeat(63))).toBeNull();
    expect(parseMaxMindChecksum("z".repeat(64))).toBeNull();
  });

  it("chooses a per-platform default directory and honours GEOIP_DIR", () => {
    expect(defaultGeoIpDir("win32", { ProgramData: "D:\\ProgramData" })).toBe("D:\\ProgramData\\NetPlus\\geoip");
    expect(defaultGeoIpDir("win32", {})).toBe("C:\\ProgramData\\NetPlus\\geoip");
    expect(defaultGeoIpDir("linux", {}, "D:\\repo")).toBe("D:\\repo\\.data\\geoip");
    expect(defaultGeoIpDir("linux", { GEOIP_DIR: "D:\\custom" }, "D:\\repo")).toBe("D:\\custom");
  });

  it("hashes exactly the bytes it was given", () => {
    expect(sha1Hex(Buffer.from("abc"))).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
    expect(sha256Hex(Buffer.from("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
