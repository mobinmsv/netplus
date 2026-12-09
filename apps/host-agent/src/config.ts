import { createPrivateKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { hostname, platform, release } from "node:os";
import {
  fallbackKeyPath,
  isEncryptedSecret,
  openSecret,
  restrictFilePermissionsSync,
  sealSecret,
} from "./secret-store.js";

export interface AgentConfig {
  server: string;
  hostId: string;
  hostname: string;
  name: string;
  privateKeyPem: string;
  publicKeyPem: string;
  controlPublicKeyPem: string;
  enrolledAt: string;
}

export interface CliOptions {
  server?: string;
  token?: string;
  name?: string;
  configPath: string;
  forceEnroll: boolean;
  pair: boolean;
  allowHttp: boolean;
  help: boolean;
  isolation: "off" | "restricted" | "restricted-desktop";
  isolationRoot?: string;
  isolationPolicy?: string;
  writeIsolationPolicy?: string;
  allowAclOnlyIsolation: boolean;
}

export function parseCli(argv: string[]): CliOptions {
  const options: CliOptions = {
    configPath: process.env.NETPLUS_AGENT_CONFIG || resolve(process.cwd(), ".data/agent.json"),
    forceEnroll: false,
    pair: false,
    allowHttp: false,
    help: false,
    isolation: "restricted",
    allowAclOnlyIsolation: false,
  };
  const isolationFromEnv = process.env.NETPLUS_AGENT_ISOLATION;
  if (isolationFromEnv === "off" || isolationFromEnv === "restricted" || isolationFromEnv === "restricted-desktop") {
    options.isolation = isolationFromEnv;
  }
  if (process.env.NETPLUS_AGENT_ISOLATION_POLICY) {
    options.isolationPolicy = resolve(process.env.NETPLUS_AGENT_ISOLATION_POLICY);
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = () => {
      const value = argv[++i];
      if (!value) throw new Error(`Missing value for ${arg}`);
      return value;
    };
    switch (arg) {
      case "--":
        break;
      case "--server":
        options.server = next();
        break;
      case "--token":
        options.token = next();
        break;
      case "--name":
        options.name = next();
        break;
      case "--config":
        options.configPath = resolve(next());
        break;
      case "--isolation":
        options.isolation = parseIsolationArg(next());
        break;
      case "--isolation-root":
        options.isolationRoot = resolve(next());
        break;
      case "--isolation-policy":
        options.isolationPolicy = resolve(next());
        break;
      case "--write-isolation-policy":
        options.writeIsolationPolicy = resolve(next());
        break;
      case "--allow-acl-only-isolation":
        options.allowAclOnlyIsolation = true;
        break;
      case "--force-enroll":
        options.forceEnroll = true;
        break;
      case "--pair":
        options.pair = true;
        break;
      case "--allow-http":
        options.allowHttp = true;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        if (arg.startsWith("--")) throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

export const HELP = `NetPlus Host Agent

Usage:
  netplus-host-agent --server https://control.example.com --token <one-time-token> --name "HOST-01"
  netplus-host-agent --config C:\\ProgramData\\NetPlus\\agent.json

Options:
  --server <url>        Control-plane base URL (http only for localhost or with --allow-http)
  --token <token>       One-time enrollment token created by an administrator
  --name <name>         Display name for this host (default: OS hostname)
  --config <path>       Agent config path (default: .data/agent.json or NETPLUS_AGENT_CONFIG)
  --isolation <mode>    off | restricted | restricted-desktop (default: restricted)
  --isolation-root <p>  Root for per-session directories (default: <config dir>/isolation)
  --isolation-policy <p>
                        Approved-executable policy JSON (default: <isolation root>/approved-executables.json)
  --write-isolation-policy <dir>
                        Validate the policy and write AppLocker/WDAC review documents, then exit
  --allow-acl-only-isolation
                        Lab-only: accept ACL-only file isolation instead of an AppContainer boundary
  --force-enroll        Enroll again even if a config already exists
  --pair                One-click browser pairing (no token); replaces an existing config
  --allow-http          Permit non-local plain HTTP (development only; never for the public internet)
  --help                Show this help

The agent stores an Ed25519 private key locally; the server only receives the public key.
On Windows the private key is protected with the current user's DPAPI credentials; on
other platforms (development only) it is encrypted with AES-256-GCM and a separate key
file. The agent never accepts executable paths from a browser. It launches only
applications included in a signed, short-lived launch ticket from the control plane.

Isolation is fail-closed. "restricted" requires a measured restricted token, Job Object,
session-directory ACL and foreground ownership validation. An AppContainer file boundary
is required for production restricted launches; until that adapter is runtime-verified,
set --allow-acl-only-isolation only in a lab, or use --isolation off explicitly for a
non-isolated demo session.
`;

function parseIsolationArg(value: string): CliOptions["isolation"] {
  if (value === "off" || value === "restricted" || value === "restricted-desktop") return value;
  throw new Error(`Invalid --isolation value: ${value} (expected off, restricted or restricted-desktop)`);
}

export function normalizeServer(input: string): string {
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Server must use http or https");
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

export function validateServerTransport(server: string, allowHttp: boolean): void {
  const url = new URL(server);
  const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol === "http:" && !local && !allowHttp) {
    throw new Error("Refusing plain HTTP to a non-local server without --allow-http");
  }
}

export async function loadConfig(path: string): Promise<AgentConfig | null> {
  if (!existsSync(path)) return null;
  const raw = await readFile(path, "utf8");
  const parsed = JSON.parse(raw) as AgentConfig;
  for (const field of ["server", "hostId", "privateKeyPem", "publicKeyPem", "controlPublicKeyPem"] as const) {
    if (!parsed[field] || typeof parsed[field] !== "string") throw new Error(`Agent config is missing ${field}`);
  }
  if (isEncryptedSecret(parsed.privateKeyPem)) {
    return { ...parsed, privateKeyPem: openSecret(parsed.privateKeyPem, fallbackKeyPath(path)) };
  }
  // Legacy plaintext config: keep working, but immediately rewrite it in the
  // protected format. If the rewrite fails (read-only or locked file), warn
  // and continue rather than bricking a working development agent.
  try {
    await saveConfig(path, parsed);
    console.warn("[config] migrated the plaintext host private key to protected storage");
  } catch (error) {
    console.warn(`[config] could not migrate the plaintext host private key: ${(error as Error).message}`);
  }
  return parsed;
}

export async function saveConfig(path: string, config: AgentConfig): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const sealed = isEncryptedSecret(config.privateKeyPem)
    ? config.privateKeyPem
    : sealSecret(config.privateKeyPem, fallbackKeyPath(path));
  const diskConfig: AgentConfig = { ...config, privateKeyPem: sealed };
  const serialized = JSON.stringify(diskConfig, null, 2);
  // Write a temp file with restrictive permissions and rename it over the
  // config so a crash cannot leave a truncated file. On Windows DPAPI already
  // makes the key unreadable by other users; the ACL hardening is defense in depth.
  const tempPath = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(tempPath, serialized, { encoding: "utf8", mode: 0o600, flag: "wx" });
    restrictFilePermissionsSync(tempPath);
    await rename(tempPath, path);
  } catch {
    // Some filesystems refuse rename-over-existing; fall back to a direct
    // write of the already-encrypted payload and clean up the temp file.
    await rm(tempPath, { force: true }).catch(() => undefined);
    await writeFile(path, serialized, { encoding: "utf8", mode: 0o600 });
    await chmod(path, 0o600).catch(() => undefined);
  }
  restrictFilePermissionsSync(path);
  await chmod(path, 0o600).catch(() => undefined);
}

export async function enroll(options: CliOptions): Promise<AgentConfig> {
  if (!options.server || !options.token) throw new Error("--server and --token are required for enrollment");
  const server = normalizeServer(options.server);
  validateServerTransport(server, options.allowHttp);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const name = options.name?.trim() || hostname();
  const response = await fetch(`${server}/api/v1/hosts/enroll`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token: options.token,
      name,
      hostname: hostname(),
      os: `${platform()} ${release()}`,
      version: "0.1.0",
      publicKeyPem,
      capabilities: {
        capture: ["window", "desktop"],
        codecs: ["jpeg", "webp"],
        maxFps: 60,
        input: true,
        clipboard: true,
        fileTransfer: true,
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => ({}))) as { hostId?: string; controlPublicKey?: string; error?: { message?: string } };
  if (!response.ok || !body.hostId || !body.controlPublicKey) {
    throw new Error(`Enrollment failed (${response.status}): ${body.error?.message ?? "invalid response"}`);
  }
  const config: AgentConfig = {
    server,
    hostId: body.hostId,
    hostname: hostname(),
    name,
    privateKeyPem,
    publicKeyPem,
    controlPublicKeyPem: body.controlPublicKey,
    enrolledAt: new Date().toISOString(),
  };
  await saveConfig(options.configPath, config);
  return config;
}

export interface PairEnrollResult {
  config: AgentConfig;
  pairingUrl: string;
}

/**
 * One-click enrollment: the agent creates a key, starts a short-lived pairing,
 * opens the admin approval URL and polls until the operator approves it. An
 * existing config is archived first so a stale/unknown_host enrollment is fully
 * replaced.
 */
export async function pairEnroll(options: CliOptions): Promise<PairEnrollResult> {
  if (!options.server) throw new Error("--server is required for --pair");
  const server = normalizeServer(options.server);
  validateServerTransport(server, options.allowHttp);
  if (existsSync(options.configPath)) {
    await rename(options.configPath, `${options.configPath}.bak-${Date.now()}`).catch(() => undefined);
  }
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const name = options.name?.trim() || hostname();
  const started = await fetch(`${server}/api/v1/hosts/pair/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name,
      hostname: hostname(),
      os: `${platform()} ${release()}`,
      version: "0.1.0",
      publicKeyPem,
      capabilities: {
        capture: ["window", "desktop"],
        codecs: ["jpeg", "webp"],
        maxFps: 60,
        input: true,
        clipboard: true,
        fileTransfer: true,
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await started.json().catch(() => ({}))) as {
    pairingId?: string;
    secret?: string;
    approveUrl?: string;
    error?: { message?: string };
  };
  if (!started.ok || !body.pairingId || !body.secret || !body.approveUrl) {
    throw new Error(`Pairing start failed (${started.status}): ${body.error?.message ?? "invalid response"}`);
  }
  const pairingUrl = body.approveUrl;
  await writeFile(`${options.configPath}.pairing-url`, pairingUrl, { encoding: "utf8", mode: 0o600 }).catch(() => undefined);
  console.log(`[agent] approve this host in the browser: ${pairingUrl}`);
  if (process.platform === "win32" && process.env.NETPLUS_PAIR_NO_BROWSER !== "1") {
    try {
      const opener = spawn("cmd", ["/c", "start", "", pairingUrl], { windowsHide: true, detached: true, stdio: "ignore" });
      opener.unref();
    } catch {
      /* the URL is printed and written to a file; the operator can open it */
    }
  }
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const statusResponse = await fetch(
      `${server}/api/v1/hosts/pair/status?id=${encodeURIComponent(body.pairingId)}&secret=${encodeURIComponent(body.secret)}`,
      { signal: AbortSignal.timeout(10_000) },
    );
    const status = (await statusResponse.json().catch(() => ({}))) as {
      status?: string;
      hostId?: string;
      controlPublicKey?: string;
      error?: { message?: string };
    };
    if (statusResponse.status === 410) throw new Error("Pairing expired; run the agent again");
    if (statusResponse.status === 403 || status.status === "denied") throw new Error("Pairing was denied by the operator");
    if (!statusResponse.ok) continue;
    if (status.status === "approved" && status.hostId && status.controlPublicKey) {
      const config: AgentConfig = {
        server,
        hostId: status.hostId,
        hostname: hostname(),
        name,
        privateKeyPem,
        publicKeyPem,
        controlPublicKeyPem: status.controlPublicKey,
        enrolledAt: new Date().toISOString(),
      };
      await saveConfig(options.configPath, config);
      await rm(`${options.configPath}.pairing-url`, { force: true }).catch(() => undefined);
      return { config, pairingUrl };
    }
  }
  throw new Error("Pairing timed out; run the agent again");
}

export function signHandshake(privateKeyPem: string, hostId: string): { ts: string; nonce: string; sig: string } {
  const ts = String(Date.now());
  const nonce = randomBytes(18).toString("base64url");
  const sig = sign(null, Buffer.from(`${hostId}.${ts}.${nonce}`), createPrivateKey(privateKeyPem)).toString("base64url");
  return { ts, nonce, sig };
}
