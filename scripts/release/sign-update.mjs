#!/usr/bin/env node
/**
 * Sign a NetPlus update manifest with a dedicated Ed25519 update key.
 *
 * This key is NOT the control-plane key and NOT a host-enrollment key. Keep it
 * offline or on a restricted build host, rotate it by publishing a new key id,
 * and revoke the old id in the control plane's key ring.
 *
 * Canonicalization must match packages/shared/src/update-manifest.ts exactly:
 * sorted object keys, no insignificant whitespace, `signature` excluded and a
 * domain-separation context prefix. The signature file records the payload
 * SHA-256 so an operator can compare two independently produced signatures.
 *
 * The private key is never printed. `--init-key` refuses to overwrite an
 * existing key unless `--force` is passed.
 *
 * Usage:
 *   node scripts/release/sign-update.mjs --init-key <private.pem> --key-id <id>
 *   node scripts/release/sign-update.mjs --manifest <unsigned.json> --key <private.pem>
 *   node scripts/release/sign-update.mjs --manifest <unsigned.json> --ephemeral
 *   node scripts/release/sign-update.mjs --verify --manifest <signed.json> --public-key <public.pem>
 *
 * Common options:
 *   --out <path>        signed manifest output (default: <manifest>.signed.json)
 *   --sig-out <path>    signature JSON output (default: signed manifest .sig)
 *   --force             allow overwriting existing output/key files
 *   --key-id <id>       assert (or name, with --init-key) the key id
 *   --help, -h          show this help
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

const SIGNING_CONTEXT = "netplus-update-manifest-v1";
const CHANNELS = new Set(["stable", "beta", "dev"]);
const PLATFORMS = new Set(["win32", "linux", "darwin"]);
const ARCHES = new Set(["x64", "arm64"]);
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_ARTIFACT_BYTES = 4 * 1024 * 1024 * 1024;

const HELP = `NetPlus update manifest signer (Ed25519)

Usage:
  node scripts/release/sign-update.mjs --init-key <private.pem> --key-id <id> [--force]
  node scripts/release/sign-update.mjs --manifest <unsigned.json> --key <private.pem> [options]
  node scripts/release/sign-update.mjs --manifest <unsigned.json> --ephemeral [options]
  node scripts/release/sign-update.mjs --verify --manifest <signed.json> --public-key <public.pem>

Options:
  --init-key <path>   Generate a new Ed25519 update key pair; writes <path> and <path>.pub
  --key <path>        Existing Ed25519 private key (PKCS#8 PEM)
  --ephemeral         Generate an in-memory key (tests only); the public key is
                      written into the .sig file, the private key is discarded
  --manifest <path>   Manifest JSON to sign (an existing signature is replaced)
  --key-id <id>       Assert the manifest key id; with --init-key it names the key
  --out <path>        Signed manifest output (default: <manifest>.signed.json)
  --sig-out <path>    Signature JSON output (default: signed manifest with .sig)
  --public-key <p>    Public key PEM for --verify
  --force             Allow overwriting existing output files
  --help, -h          Show this help

The private key is never printed. This signs the update manifest only; it does
not sign Windows binaries (Authenticode remains a separate task).`;

function fail(message) {
  console.error(`sign-update: ${message}`);
  process.exit(1);
}

function canonicalize(value) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry)}`)
      .join(",")}}`;
  }
  throw new Error(`cannot canonicalize ${typeof value}`);
}

function signingPayload(manifest) {
  const { signature: _signature, ...body } = manifest;
  return `${SIGNING_CONTEXT}\n${canonicalize(body)}`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assertKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${label} has unknown field "${key}"`);
  }
  for (const key of allowed) {
    if (!(key in value)) throw new Error(`${label} is missing "${key}"`);
  }
}

function assertUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("artifact.url is not a URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("artifact.url must use http(s)");
  if (url.username || url.password) throw new Error("artifact.url must not contain credentials");
}

function validateManifestBody(body) {
  if (!isPlainObject(body)) throw new Error("manifest must be a JSON object");
  assertKeys(
    body,
    [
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
    ],
    "manifest",
  );
  if (body.schemaVersion !== 1) throw new Error("schemaVersion must be 1");
  if (body.product !== "netplus") throw new Error("product must be netplus");
  if (!CHANNELS.has(body.channel)) throw new Error("channel is invalid");
  if (typeof body.version !== "string" || !SEMVER.test(body.version)) throw new Error("version is not semantic");
  if (!PLATFORMS.has(body.platform)) throw new Error("platform is invalid");
  if (!ARCHES.has(body.arch)) throw new Error("arch is invalid");
  if (typeof body.minVersion !== "string" || !SEMVER.test(body.minVersion)) throw new Error("minVersion is not semantic");
  if (typeof body.rollbackFloor !== "string" || !SEMVER.test(body.rollbackFloor)) {
    throw new Error("rollbackFloor is not semantic");
  }
  if (typeof body.publishedAt !== "string" || !ISO_UTC.test(body.publishedAt) || !Number.isFinite(Date.parse(body.publishedAt))) {
    throw new Error("publishedAt must be an ISO-8601 UTC timestamp");
  }
  if (typeof body.expiresAt !== "string" || !ISO_UTC.test(body.expiresAt) || !Number.isFinite(Date.parse(body.expiresAt))) {
    throw new Error("expiresAt must be an ISO-8601 UTC timestamp");
  }
  if (Date.parse(body.expiresAt) <= Date.parse(body.publishedAt)) throw new Error("expiresAt must be after publishedAt");
  if (!isPlainObject(body.artifact)) throw new Error("artifact must be an object");
  assertKeys(body.artifact, ["url", "size", "sha256"], "artifact");
  if (typeof body.artifact.url !== "string" || body.artifact.url.length > 2048) throw new Error("artifact.url is invalid");
  assertUrl(body.artifact.url);
  if (!Number.isSafeInteger(body.artifact.size) || body.artifact.size <= 0 || body.artifact.size > MAX_ARTIFACT_BYTES) {
    throw new Error("artifact.size must be a positive integer within the supported limit");
  }
  if (typeof body.artifact.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.artifact.sha256)) {
    throw new Error("artifact.sha256 must be 64 lowercase hexadecimal characters");
  }
  if (typeof body.keyId !== "string" || !KEY_ID.test(body.keyId)) throw new Error("keyId is invalid");
}

function assertNoDuplicateKeys(text) {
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

function fingerprint(publicKey) {
  return createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("hex");
}

function ensureEd25519(key, label) {
  if (key.asymmetricKeyType !== "ed25519") throw new Error(`${label} is not an Ed25519 key`);
}

function readJsonFile(path) {
  const text = requireReadFile(path);
  if (Buffer.byteLength(text, "utf8") > 64 * 1024) throw new Error("manifest is too large (64 KiB limit)");
  assertNoDuplicateKeys(text);
  return JSON.parse(text);
}

// readFileSync keeps the duplicate-key scan and parse in one synchronous step.
function requireReadFile(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`cannot read ${path}: ${error.message}`);
  }
}

function defaultOutPath(manifestPath) {
  return /\.json$/i.test(manifestPath) ? manifestPath.replace(/\.json$/i, ".signed.json") : `${manifestPath}.signed.json`;
}

function defaultSigPath(outPath) {
  return /\.json$/i.test(outPath) ? outPath.replace(/\.json$/i, ".sig") : `${outPath}.sig`;
}

async function writeNewFile(path, contents, force, mode) {
  if (!force && existsSync(path)) throw new Error(`refusing to overwrite ${path}; pass --force`);
  await writeFile(path, contents, { encoding: "utf8", mode });
  await chmod(path, mode).catch(() => undefined);
}

const { values } = parseArgs({
  options: {
    "init-key": { type: "string" },
    key: { type: "string" },
    ephemeral: { type: "boolean", default: false },
    manifest: { type: "string" },
    "key-id": { type: "string" },
    out: { type: "string" },
    "sig-out": { type: "string" },
    "public-key": { type: "string" },
    verify: { type: "boolean", default: false },
    force: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
  allowPositionals: false,
});

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

try {
  if (values["init-key"]) {
    if (values.key || values.ephemeral) throw new Error("--init-key cannot be combined with --key or --ephemeral");
    if (!values["key-id"]) throw new Error("--key-id is required with --init-key");
    if (!KEY_ID.test(values["key-id"])) throw new Error("--key-id is invalid");
    const privatePath = values["init-key"];
    const publicPath = `${privatePath}.pub`;
    if (!values.force && existsSync(privatePath)) {
      throw new Error(`refusing to overwrite existing update key ${privatePath}; pass --force only after a deliberate rotation`);
    }
    if (!values.force && existsSync(publicPath)) {
      throw new Error(`refusing to overwrite existing update public key ${publicPath}; pass --force`);
    }
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    await writeNewFile(privatePath, privateKey.export({ type: "pkcs8", format: "pem" }).toString(), values.force, 0o600);
    await writeNewFile(publicPath, publicKey.export({ type: "spki", format: "pem" }).toString(), values.force, 0o644);
    console.log(
      JSON.stringify(
        {
          status: "key-created",
          keyId: values["key-id"],
          privateKeyPath: privatePath,
          publicKeyPath: publicPath,
          publicKeySha256: fingerprint(publicKey),
          note: "Private key bytes were never printed. Restrict and back up this file outside the repository.",
        },
        null,
        2,
      ),
    );
    process.exit(0);
  }

  if (values.verify) {
    if (!values.manifest || !values["public-key"]) throw new Error("--verify requires --manifest and --public-key");
    const manifest = readJsonFile(values.manifest);
    if (typeof manifest.signature !== "string" || !/^[A-Za-z0-9_-]+$/.test(manifest.signature)) {
      throw new Error("manifest has no base64url signature");
    }
    if (values["key-id"] && manifest.keyId !== values["key-id"]) throw new Error("manifest keyId does not match --key-id");
    const publicKey = createPublicKey(readFileSync(values["public-key"], "utf8"));
    ensureEd25519(publicKey, "public key");
    const ok = verify(null, Buffer.from(signingPayload(manifest), "utf8"), publicKey, Buffer.from(manifest.signature, "base64url"));
    if (!ok) throw new Error("signature is invalid");
    console.log(JSON.stringify({ status: "valid", keyId: manifest.keyId, version: manifest.version }, null, 2));
    process.exit(0);
  }

  if (!values.manifest) throw new Error("--manifest is required (or use --init-key / --verify)");
  if (Boolean(values.key) === Boolean(values.ephemeral)) throw new Error("pass exactly one of --key <path> or --ephemeral");

  const input = readJsonFile(values.manifest);
  const { signature: _existingSignature, ...body } = input;
  validateManifestBody(body);
  if (values["key-id"] && body.keyId !== values["key-id"]) {
    throw new Error(`manifest keyId "${body.keyId}" does not match --key-id "${values["key-id"]}"`);
  }

  let privateKey;
  let publicKey;
  if (values.key) {
    privateKey = createPrivateKey(readFileSync(values.key, "utf8"));
    ensureEd25519(privateKey, "private key");
    publicKey = createPublicKey(privateKey);
  } else {
    const generated = generateKeyPairSync("ed25519");
    privateKey = generated.privateKey;
    publicKey = generated.publicKey;
  }

  const payload = signingPayload(body);
  const signature = sign(null, Buffer.from(payload, "utf8"), privateKey).toString("base64url");
  const signed = { ...body, signature };
  const outPath = values.out ?? defaultOutPath(values.manifest);
  const sigPath = values["sig-out"] ?? defaultSigPath(outPath);
  const sigFile = {
    schemaVersion: 1,
    keyId: body.keyId,
    signature,
    payloadSha256: createHash("sha256").update(payload, "utf8").digest("hex"),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    signingContext: SIGNING_CONTEXT,
  };
  await writeNewFile(outPath, `${JSON.stringify(signed, null, 2)}\n`, values.force, 0o644);
  await writeNewFile(sigPath, `${JSON.stringify(sigFile, null, 2)}\n`, values.force, 0o644);
  console.log(
    JSON.stringify(
      {
        status: "signed",
        keyId: body.keyId,
        version: body.version,
        platform: body.platform,
        arch: body.arch,
        signedManifest: outPath,
        signatureFile: sigPath,
        payloadSha256: sigFile.payloadSha256,
        publicKeySha256: fingerprint(publicKey),
        ephemeral: !values.key,
      },
      null,
      2,
    ),
  );
} catch (error) {
  fail(error?.message ?? String(error));
}
