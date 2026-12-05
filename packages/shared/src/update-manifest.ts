/**
 * Canonical NetPlus update manifest and Ed25519 verification.
 *
 * This module is transport-agnostic and deliberately has no I/O. The control
 * plane stores and serves signed manifests, the host agent verifies them before
 * staging an artifact, and the Electron helper verifies the same shape.
 *
 * Signing key separation: an update signing key is NOT the control-plane key
 * (`CONTROL_KEY_DIR`) and NOT a host enrollment key. The key id selects a
 * public key from a pinned key ring; revoked ids deny even when the public key
 * is still present.
 *
 * The signature covers the canonical JSON body (sorted keys, no whitespace)
 * prefixed with a domain-separation context. `signature` itself is excluded.
 * `JSON.parse` silently keeps the last duplicate key, so raw manifests are
 * scanned for duplicate object keys before parsing.
 *
 * Nothing here claims Authenticode or publisher identity: this verifies that a
 * manifest was signed by a pinned Ed25519 update key and that its policy
 * (time window, platform, version floor, artifact hash) is acceptable.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { z } from "zod";

export const UPDATE_PRODUCT = "netplus" as const;
export const UPDATE_MANIFEST_SCHEMA_VERSION = 1 as const;
export const UPDATE_SIGNING_CONTEXT = "netplus-update-manifest-v1" as const;
export const MAX_UPDATE_MANIFEST_BYTES = 64 * 1024;
export const MAX_UPDATE_ARTIFACT_BYTES = 4 * 1024 * 1024 * 1024;

export const UPDATE_CHANNELS = ["stable", "beta", "dev"] as const;
export const UPDATE_PLATFORMS = ["win32", "linux", "darwin"] as const;
export const UPDATE_ARCHES = ["x64", "arm64"] as const;

export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];
export type UpdatePlatform = (typeof UPDATE_PLATFORMS)[number];
export type UpdateArch = (typeof UPDATE_ARCHES)[number];

export type UpdateVerifyFailureCode =
  | "malformed_json"
  | "duplicate_key"
  | "invalid_manifest"
  | "unknown_key"
  | "revoked_key"
  | "invalid_key"
  | "bad_signature"
  | "not_yet_valid"
  | "expired"
  | "product_mismatch"
  | "channel_mismatch"
  | "platform_mismatch"
  | "arch_mismatch"
  | "invalid_version"
  | "version_below_installed"
  | "version_below_floor"
  | "installed_below_min_version"
  | "artifact_size_mismatch"
  | "artifact_hash_mismatch";

export interface UpdateVerificationFailure {
  ok: false;
  code: UpdateVerifyFailureCode;
  message: string;
}

export interface UpdateVerificationSuccess {
  ok: true;
  manifest: UpdateManifest;
}

export type UpdateVerificationResult = UpdateVerificationSuccess | UpdateVerificationFailure;

export interface UpdateKeyRing {
  /** key id -> Ed25519 SPKI public key in PEM. */
  keys: Readonly<Record<string, string>>;
  /** Key ids that must never verify again, even while their public key is pinned. */
  revoked?: readonly string[];
}

export interface UpdateExpectations {
  product?: string;
  channel?: string;
  platform?: string;
  arch?: string;
  /** Version currently installed on the target; a downgrade is denied. */
  installedVersion?: string;
}

export interface UpdateArtifactInput {
  bytes: Uint8Array;
  /** Hash the caller computed independently; must also match the manifest. */
  sha256?: string;
  /** Size the caller observed; must also match the manifest. */
  size?: number;
}

export interface UpdateVerifyOptions {
  keyRing: UpdateKeyRing;
  now?: number;
  expected?: UpdateExpectations;
  artifact?: UpdateArtifactInput;
}

export class UpdateManifestError extends Error {
  constructor(
    public readonly code: UpdateVerifyFailureCode,
    message: string,
  ) {
    super(message);
    this.name = "UpdateManifestError";
  }
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
  build: string[];
}

// Official SemVer 2.0.0 expression (numbered identifiers may not have leading zeros).
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function parseSemver(input: string): ParsedSemver | null {
  if (typeof input !== "string" || input.length === 0 || input.length > 128) return null;
  const match = SEMVER_PATTERN.exec(input);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
    build: match[5] ? match[5].split(".") : [],
  };
}

export function isValidSemver(input: string): boolean {
  return parseSemver(input) !== null;
}

/** SemVer 2.0.0 precedence (build metadata never participates). */
export function compareSemver(a: string, b: string): number {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) throw new UpdateManifestError("invalid_version", `Invalid semantic version: ${!left ? a : b}`);
  for (const key of ["major", "minor", "patch"] as const) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1;
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;
  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < length; i++) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const lNumeric = /^\d+$/.test(l);
    const rNumeric = /^\d+$/.test(r);
    if (lNumeric && rNumeric) {
      // Numeric identifiers may exceed Number.MAX_SAFE_INTEGER; compare by
      // length then lexicographically (leading zeros are forbidden).
      if (l.length !== r.length) return l.length > r.length ? 1 : -1;
      return l > r ? 1 : -1;
    }
    if (lNumeric) return -1;
    if (rNumeric) return 1;
    return l > r ? 1 : -1;
  }
  return 0;
}

/**
 * Deterministic JSON: object keys sorted, no insignificant whitespace.
 * Values must be JSON-safe (the manifest schema guarantees this).
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Cannot canonicalize a non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
  }
  throw new TypeError(`Cannot canonicalize a ${typeof value} value`);
}

/** The exact byte sequence an update key signs. */
export function updateManifestSigningPayload(manifest: UnsignedUpdateManifest | UpdateManifest): string {
  const { signature: _signature, ...body } = manifest as UpdateManifest;
  return `${UPDATE_SIGNING_CONTEXT}\n${canonicalJson(body)}`;
}

const IsoUtcTimestamp = z
  .string()
  .max(40)
  .refine(
    (value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value)),
    "must be an ISO-8601 UTC timestamp such as 2026-12-05T10:00:00.000Z",
  );

const Semver = z.string().max(128).refine((value) => isValidSemver(value), "must be a semantic version");
const Sha256Hex = z.string().regex(/^[a-f0-9]{64}$/, "must be 64 lowercase hexadecimal characters");
const KeyId = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const Signature = z.string().min(1).max(512).regex(/^[A-Za-z0-9_-]+$/, "must be base64url");
const ArtifactUrl = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "must be an http(s) URL without embedded credentials");

const manifestFields = {
  schemaVersion: z.literal(UPDATE_MANIFEST_SCHEMA_VERSION),
  product: z.literal(UPDATE_PRODUCT),
  channel: z.enum(UPDATE_CHANNELS),
  version: Semver,
  platform: z.enum(UPDATE_PLATFORMS),
  arch: z.enum(UPDATE_ARCHES),
  minVersion: Semver,
  rollbackFloor: Semver,
  publishedAt: IsoUtcTimestamp,
  expiresAt: IsoUtcTimestamp,
  artifact: z.strictObject({
    url: ArtifactUrl,
    size: z.number().int().positive().max(MAX_UPDATE_ARTIFACT_BYTES),
    sha256: Sha256Hex,
  }),
  keyId: KeyId,
} as const;

function checkManifestConsistency(
  value: { version: string; minVersion: string; rollbackFloor: string; publishedAt: string; expiresAt: string },
  ctx: z.RefinementCtx,
): void {
  if (Date.parse(value.expiresAt) <= Date.parse(value.publishedAt)) {
    ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "expiresAt must be after publishedAt" });
  }
  // Shape-level semver checks may already have failed; do not throw from here.
  try {
    if (compareSemver(value.minVersion, value.version) > 0) {
      ctx.addIssue({ code: "custom", path: ["minVersion"], message: "minVersion cannot be newer than version" });
    }
  } catch {
    // A separate invalid-semver issue is reported by the field schemas.
  }
}

export const UnsignedUpdateManifestSchema = z.strictObject(manifestFields).superRefine(checkManifestConsistency);

export const UpdateManifestSchema = z
  .strictObject({ ...manifestFields, signature: Signature })
  .superRefine(checkManifestConsistency);

export type UnsignedUpdateManifest = z.infer<typeof UnsignedUpdateManifestSchema>;
export type UpdateManifest = z.infer<typeof UpdateManifestSchema>;

function zodMessage(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "$"}: ${issue.message}`)
    .join("; ");
}

/**
 * Reject duplicate object keys before JSON.parse can silently discard one.
 * This is a structural scan, not a second JSON parser: strings, escapes and
 * container nesting are tracked only far enough to identify object keys.
 */
export function assertNoDuplicateJsonKeys(text: string): void {
  let index = 0;
  const stack: Array<{ kind: "object"; keys: Set<string>; expectingKey: boolean } | { kind: "array" }> = [];
  const skipWhitespace = (): void => {
    while (index < text.length && /\s/.test(text[index]!)) index++;
  };
  const readString = (): string => {
    const start = index;
    index++;
    while (index < text.length) {
      const char = text[index]!;
      if (char === "\\") {
        index += 2;
        continue;
      }
      if (char === '"') {
        index++;
        return JSON.parse(text.slice(start, index)) as string;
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
        if (top.keys.has(value)) throw new UpdateManifestError("duplicate_key", `Duplicate JSON key: ${value}`);
        top.keys.add(value);
        top.expectingKey = false;
      }
      continue;
    }
    if (char === "{") {
      stack.push({ kind: "object", keys: new Set<string>(), expectingKey: true });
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

export function parseUpdateManifest(raw: string | unknown): UpdateManifest {
  let value: unknown;
  if (typeof raw === "string") {
    if (Buffer.byteLength(raw, "utf8") > MAX_UPDATE_MANIFEST_BYTES) {
      throw new UpdateManifestError("invalid_manifest", "Update manifest is too large");
    }
    try {
      assertNoDuplicateJsonKeys(raw);
    } catch (error) {
      if (error instanceof UpdateManifestError) throw error;
      throw new UpdateManifestError("malformed_json", `Update manifest is not valid JSON: ${(error as Error).message}`);
    }
    try {
      value = JSON.parse(raw);
    } catch (error) {
      throw new UpdateManifestError("malformed_json", `Update manifest is not valid JSON: ${(error as Error).message}`);
    }
  } else {
    value = raw;
  }
  const parsed = UpdateManifestSchema.safeParse(value);
  if (!parsed.success) throw new UpdateManifestError("invalid_manifest", zodMessage(parsed.error));
  return parsed.data;
}

function ed25519PublicKey(pem: string): KeyObject {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("not an Ed25519 public key");
  return key;
}

export function verifyUpdateManifestSignature(
  manifest: UpdateManifest,
  keyRing: UpdateKeyRing,
): { ok: true } | UpdateVerificationFailure {
  if ((keyRing.revoked ?? []).includes(manifest.keyId)) {
    return { ok: false, code: "revoked_key", message: `Update key ${manifest.keyId} is revoked` };
  }
  const publicKeyPem = keyRing.keys[manifest.keyId];
  if (!publicKeyPem) {
    return { ok: false, code: "unknown_key", message: `Update key ${manifest.keyId} is not trusted` };
  }
  let key: KeyObject;
  try {
    key = ed25519PublicKey(publicKeyPem);
  } catch {
    return { ok: false, code: "invalid_key", message: `Update key ${manifest.keyId} is not a usable Ed25519 public key` };
  }
  const signature = Buffer.from(manifest.signature, "base64url");
  if (signature.length !== 64) {
    return { ok: false, code: "bad_signature", message: "Update signature has the wrong length" };
  }
  let valid = false;
  try {
    valid = verify(null, Buffer.from(updateManifestSigningPayload(manifest), "utf8"), key, signature);
  } catch {
    valid = false;
  }
  return valid ? { ok: true } : { ok: false, code: "bad_signature", message: "Update signature does not match the manifest" };
}

/** Sign an unsigned manifest. The private key must be a dedicated update key. */
export function signUpdateManifest(unsigned: UnsignedUpdateManifest, privateKeyPem: string): UpdateManifest {
  const parsed = UnsignedUpdateManifestSchema.safeParse(unsigned);
  if (!parsed.success) throw new UpdateManifestError("invalid_manifest", zodMessage(parsed.error));
  const key = createPrivateKey(privateKeyPem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("The update signing key must be Ed25519");
  const signature = sign(null, Buffer.from(updateManifestSigningPayload(parsed.data), "utf8"), key).toString("base64url");
  return { ...parsed.data, signature };
}

export function verifyUpdateArtifact(
  manifest: Pick<UpdateManifest, "artifact">,
  bytes: Uint8Array,
  options: { sha256?: string; size?: number } = {},
): { ok: true; sha256: string; size: number } | UpdateVerificationFailure {
  const size = bytes.byteLength;
  if (size !== manifest.artifact.size || (options.size !== undefined && options.size !== size)) {
    return {
      ok: false,
      code: "artifact_size_mismatch",
      message: `Artifact size ${size} does not match the expected ${manifest.artifact.size}`,
    };
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (options.sha256 !== undefined && options.sha256.toLowerCase() !== digest) {
    return { ok: false, code: "artifact_hash_mismatch", message: "Supplied artifact hash does not match the downloaded bytes" };
  }
  if (digest !== manifest.artifact.sha256) {
    return { ok: false, code: "artifact_hash_mismatch", message: "Artifact SHA-256 does not match the signed manifest" };
  }
  return { ok: true, sha256: digest, size };
}

/**
 * Full verification order: parse/schema -> key ring -> signature -> time
 * window -> expected target -> version policy -> supplied artifact bytes.
 * Signature is checked before manifest fields are trusted for decisions.
 */
export function verifyUpdateManifest(raw: string | unknown, options: UpdateVerifyOptions): UpdateVerificationResult {
  let manifest: UpdateManifest;
  try {
    manifest = parseUpdateManifest(raw);
  } catch (error) {
    if (error instanceof UpdateManifestError) return { ok: false, code: error.code, message: error.message };
    return { ok: false, code: "invalid_manifest", message: (error as Error).message };
  }

  const signature = verifyUpdateManifestSignature(manifest, options.keyRing);
  if (!signature.ok) return signature;

  const now = options.now ?? Date.now();
  const publishedAt = Date.parse(manifest.publishedAt);
  const expiresAt = Date.parse(manifest.expiresAt);
  if (now < publishedAt) {
    return { ok: false, code: "not_yet_valid", message: `Update manifest is not valid before ${manifest.publishedAt}` };
  }
  if (now >= expiresAt) {
    return { ok: false, code: "expired", message: `Update manifest expired at ${manifest.expiresAt}` };
  }

  const expected = options.expected ?? {};
  if (manifest.product !== (expected.product ?? UPDATE_PRODUCT)) {
    return { ok: false, code: "product_mismatch", message: `Update is for ${manifest.product}` };
  }
  if (expected.channel !== undefined && manifest.channel !== expected.channel) {
    return { ok: false, code: "channel_mismatch", message: `Update is for channel ${manifest.channel}` };
  }
  if (expected.platform !== undefined && manifest.platform !== expected.platform) {
    return { ok: false, code: "platform_mismatch", message: `Update is for platform ${manifest.platform}` };
  }
  if (expected.arch !== undefined && manifest.arch !== expected.arch) {
    return { ok: false, code: "arch_mismatch", message: `Update is for architecture ${manifest.arch}` };
  }

  if (compareSemver(manifest.version, manifest.rollbackFloor) < 0) {
    return {
      ok: false,
      code: "version_below_floor",
      message: `Update version ${manifest.version} is below the rollback floor ${manifest.rollbackFloor}`,
    };
  }

  if (expected.installedVersion !== undefined) {
    if (!isValidSemver(expected.installedVersion)) {
      return { ok: false, code: "invalid_version", message: "Installed version is not a semantic version" };
    }
    if (compareSemver(manifest.version, expected.installedVersion) < 0) {
      return {
        ok: false,
        code: "version_below_installed",
        message: `Update version ${manifest.version} is older than installed ${expected.installedVersion}`,
      };
    }
    if (compareSemver(expected.installedVersion, manifest.minVersion) < 0) {
      return {
        ok: false,
        code: "installed_below_min_version",
        message: `Installed ${expected.installedVersion} is older than the minimum ${manifest.minVersion}`,
      };
    }
  }

  if (options.artifact) {
    const artifact = verifyUpdateArtifact(manifest, options.artifact.bytes, {
      sha256: options.artifact.sha256,
      size: options.artifact.size,
    });
    if (!artifact.ok) return artifact;
  }

  return { ok: true, manifest };
}
