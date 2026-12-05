/**
 * Electron client update verification helper (P-016).
 *
 * VERIFICATION ONLY. This module is not wired into main.mjs yet: there is no
 * auto-update timer, no silent download, no unsigned fallback and no apply
 * path. An integrator may later call these helpers, but installation and
 * restart remain a separate reviewed change (P-041) and Authenticode remains
 * P-022.
 *
 * The canonicalization and policy checks mirror
 * packages/shared/src/update-manifest.ts. A unit test signs with the shared
 * module and verifies here so the two implementations cannot drift silently.
 */
import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";

export const UPDATE_SIGNING_CONTEXT = "netplus-update-manifest-v1";
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_ARTIFACT_BYTES = 4 * 1024 * 1024 * 1024;
const CHANNELS = ["stable", "beta", "dev"];
const PLATFORMS = ["win32", "linux", "darwin"];
const ARCHES = ["x64", "arm64"];
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MANIFEST_KEYS = [
  "schemaVersion",
  "product",
  "channel",
  "version",
  "platform",
  "arch",
  "minVersion",
  "rollbackFloor",
  "publishedAt",
  "expiresAt",
  "artifact",
  "keyId",
  "signature",
];

function fail(code, message) {
  return { ok: false, code, message };
}

export function canonicalJson(value) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Cannot canonicalize a non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(",")}}`;
  }
  throw new TypeError(`Cannot canonicalize a ${typeof value} value`);
}

function signingPayload(manifest) {
  const { signature: _signature, ...body } = manifest;
  return `${UPDATE_SIGNING_CONTEXT}\n${canonicalJson(body)}`;
}

function assertNoDuplicateJsonKeys(text) {
  let index = 0;
  const stack = [];
  const skipWhitespace = () => {
    while (index < text.length && /\s/.test(text[index])) index++;
  };
  const readString = () => {
    const start = index;
    index++;
    while (index < text.length) {
      const char = text[index];
      if (char === "\\") {
        index += 2;
        continue;
      }
      if (char === '"') {
        index++;
        return JSON.parse(text.slice(start, index));
      }
      index++;
    }
    throw new Error("unterminated string");
  };
  while (index < text.length) {
    skipWhitespace();
    const char = text[index];
    if (char === undefined) break;
    if (char === '"') {
      const top = stack[stack.length - 1];
      const value = readString();
      if (top?.kind === "object" && top.expectingKey) {
        if (top.keys.has(value)) throw new Error(`duplicate JSON key "${value}"`);
        top.keys.add(value);
        top.expectingKey = false;
      }
      continue;
    }
    if (char === "{") {
      stack.push({ kind: "object", keys: new Set(), expectingKey: true });
      index++;
      continue;
    }
    if (char === "[") {
      stack.push({ kind: "array" });
      index++;
      continue;
    }
    if (char === "}" || char === "]") {
      stack.pop();
      index++;
      continue;
    }
    if (char === ",") {
      const top = stack[stack.length - 1];
      if (top?.kind === "object") top.expectingKey = true;
      index++;
      continue;
    }
    index++;
  }
}

function parseSemver(input) {
  if (typeof input !== "string" || input.length === 0 || input.length > 128) return null;
  const match = SEMVER.exec(input);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

function compareSemver(left, right) {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) throw new Error(`Invalid semantic version: ${!a ? left : right}`);
  for (const key of ["major", "minor", "patch"]) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < length; i++) {
    const l = a.prerelease[i];
    const r = b.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNumeric = /^\d+$/.test(l);
    const rNumeric = /^\d+$/.test(r);
    if (lNumeric && rNumeric) {
      if (l.length !== r.length) return l.length > r.length ? 1 : -1;
      return l > r ? 1 : -1;
    }
    if (lNumeric) return -1;
    if (rNumeric) return 1;
    return l > r ? 1 : -1;
  }
  return 0;
}

function validateUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validateShape(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "manifest must be a JSON object";
  for (const key of Object.keys(value)) {
    if (!MANIFEST_KEYS.includes(key)) return `unknown field "${key}"`;
  }
  for (const key of MANIFEST_KEYS) {
    if (!(key in value)) return `missing field "${key}"`;
  }
  if (value.schemaVersion !== 1) return "schemaVersion must be 1";
  if (value.product !== "netplus") return "product must be netplus";
  if (!CHANNELS.includes(value.channel)) return "channel is invalid";
  if (!parseSemver(value.version)) return "version is not semantic";
  if (!PLATFORMS.includes(value.platform)) return "platform is invalid";
  if (!ARCHES.includes(value.arch)) return "arch is invalid";
  if (!parseSemver(value.minVersion)) return "minVersion is not semantic";
  if (!parseSemver(value.rollbackFloor)) return "rollbackFloor is not semantic";
  if (typeof value.publishedAt !== "string" || !ISO_UTC.test(value.publishedAt) || !Number.isFinite(Date.parse(value.publishedAt))) {
    return "publishedAt is not an ISO-8601 UTC timestamp";
  }
  if (typeof value.expiresAt !== "string" || !ISO_UTC.test(value.expiresAt) || !Number.isFinite(Date.parse(value.expiresAt))) {
    return "expiresAt is not an ISO-8601 UTC timestamp";
  }
  if (Date.parse(value.expiresAt) <= Date.parse(value.publishedAt)) return "expiresAt must be after publishedAt";
  if (compareSemver(value.minVersion, value.version) > 0) return "minVersion cannot be newer than version";
  if (!value.artifact || typeof value.artifact !== "object" || Array.isArray(value.artifact)) return "artifact must be an object";
  const artifactKeys = ["url", "size", "sha256"];
  for (const key of Object.keys(value.artifact)) {
    if (!artifactKeys.includes(key)) return `unknown artifact field "${key}"`;
  }
  for (const key of artifactKeys) {
    if (!(key in value.artifact)) return `missing artifact field "${key}"`;
  }
  if (typeof value.artifact.url !== "string" || value.artifact.url.length > 2048 || !validateUrl(value.artifact.url)) {
    return "artifact.url must be an http(s) URL without credentials";
  }
  if (
    !Number.isSafeInteger(value.artifact.size) ||
    value.artifact.size <= 0 ||
    value.artifact.size > MAX_ARTIFACT_BYTES
  ) {
    return "artifact.size is invalid";
  }
  if (typeof value.artifact.sha256 !== "string" || !SHA256.test(value.artifact.sha256)) {
    return "artifact.sha256 must be 64 lowercase hexadecimal characters";
  }
  if (typeof value.keyId !== "string" || !KEY_ID.test(value.keyId)) return "keyId is invalid";
  if (typeof value.signature !== "string" || !BASE64URL.test(value.signature)) return "signature must be base64url";
  return null;
}

export function parseUpdateManifest(raw) {
  let value;
  if (typeof raw === "string") {
    if (Buffer.byteLength(raw, "utf8") > MAX_MANIFEST_BYTES) return fail("invalid_manifest", "manifest is too large");
    try {
      assertNoDuplicateJsonKeys(raw);
    } catch (error) {
      return fail("duplicate_key", error.message);
    }
    try {
      value = JSON.parse(raw);
    } catch (error) {
      return fail("malformed_json", `manifest is not valid JSON: ${error.message}`);
    }
  } else {
    value = raw;
  }
  const shapeError = validateShape(value);
  if (shapeError) return fail("invalid_manifest", shapeError);
  return { ok: true, manifest: value };
}

export function verifyUpdateManifest(raw, options = {}) {
  const parsed = parseUpdateManifest(raw);
  if (!parsed.ok) return parsed;
  const manifest = parsed.manifest;

  const keyRing = options.keyRing ?? { keys: {} };
  const revoked = Array.isArray(keyRing.revoked) ? keyRing.revoked : [];
  if (revoked.includes(manifest.keyId)) return fail("revoked_key", `Update key ${manifest.keyId} is revoked`);
  const pem = keyRing.keys?.[manifest.keyId];
  if (!pem || typeof pem !== "string") return fail("unknown_key", `Update key ${manifest.keyId} is not trusted`);

  let publicKey;
  try {
    publicKey = createPublicKey(pem);
    if (publicKey.asymmetricKeyType !== "ed25519") throw new Error("not Ed25519");
  } catch {
    return fail("invalid_key", `Update key ${manifest.keyId} is not a usable Ed25519 public key`);
  }
  const signature = Buffer.from(manifest.signature, "base64url");
  if (signature.length !== 64) return fail("bad_signature", "Update signature has the wrong length");
  let valid = false;
  try {
    valid = cryptoVerify(null, Buffer.from(signingPayload(manifest), "utf8"), publicKey, signature);
  } catch {
    valid = false;
  }
  if (!valid) return fail("bad_signature", "Update signature does not match the manifest");

  const now = options.now ?? Date.now();
  if (now < Date.parse(manifest.publishedAt)) return fail("not_yet_valid", "Update manifest is not valid yet");
  if (now >= Date.parse(manifest.expiresAt)) return fail("expired", "Update manifest has expired");

  const expected = options.expected ?? {};
  if (manifest.product !== (expected.product ?? "netplus")) return fail("product_mismatch", "Update is for another product");
  if (expected.channel !== undefined && manifest.channel !== expected.channel) {
    return fail("channel_mismatch", "Update is for another channel");
  }
  if (expected.platform !== undefined && manifest.platform !== expected.platform) {
    return fail("platform_mismatch", "Update is for another platform");
  }
  if (expected.arch !== undefined && manifest.arch !== expected.arch) {
    return fail("arch_mismatch", "Update is for another architecture");
  }
  if (compareSemver(manifest.version, manifest.rollbackFloor) < 0) {
    return fail("version_below_floor", "Update version is below the rollback floor");
  }
  if (expected.installedVersion !== undefined) {
    if (!parseSemver(expected.installedVersion)) return fail("invalid_version", "Installed version is invalid");
    if (compareSemver(manifest.version, expected.installedVersion) < 0) {
      return fail("version_below_installed", "Update is older than the installed version");
    }
    if (compareSemver(expected.installedVersion, manifest.minVersion) < 0) {
      return fail("installed_below_min_version", "Installed version is too old for this update");
    }
  }

  if (options.artifactBytes) {
    const artifact = verifyUpdateArtifact(manifest, options.artifactBytes, {
      sha256: options.artifactSha256,
      size: options.artifactSize,
    });
    if (!artifact.ok) return artifact;
  }
  return { ok: true, manifest };
}

export function verifyUpdateArtifact(manifest, bytes, options = {}) {
  const size = bytes.byteLength;
  if (size !== manifest.artifact.size || (options.size !== undefined && options.size !== size)) {
    return fail("artifact_size_mismatch", "Artifact size does not match the signed manifest");
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (options.sha256 !== undefined && String(options.sha256).toLowerCase() !== digest) {
    return fail("artifact_hash_mismatch", "Supplied artifact hash does not match the bytes");
  }
  if (digest !== manifest.artifact.sha256) {
    return fail("artifact_hash_mismatch", "Artifact SHA-256 does not match the signed manifest");
  }
  return { ok: true, sha256: digest, size };
}

export async function verifyArtifactFile(manifest, filePath) {
  try {
    const info = await stat(filePath);
    if (info.size !== manifest.artifact.size) return fail("artifact_size_mismatch", "Artifact file has the wrong size");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(filePath)) hash.update(chunk);
    const digest = hash.digest("hex");
    if (digest !== manifest.artifact.sha256) return fail("artifact_hash_mismatch", "Artifact file hash does not match the manifest");
    return { ok: true, sha256: digest, size: info.size };
  } catch (error) {
    return fail("io_error", `Cannot read the artifact file: ${error.message}`);
  }
}

export async function readVerifiedManifestFile(manifestPath, options = {}) {
  try {
    const raw = await readFile(manifestPath, "utf8");
    return verifyUpdateManifest(raw, options);
  } catch (error) {
    return fail("io_error", `Cannot read the update manifest: ${error.message}`);
  }
}
