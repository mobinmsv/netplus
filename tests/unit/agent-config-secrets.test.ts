import { afterEach, describe, expect, it } from "vitest";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, saveConfig, type AgentConfig } from "../../apps/host-agent/src/config.js";
import { AES_GCM_PREFIX, DPAPI_PREFIX, isEncryptedSecret } from "../../apps/host-agent/src/secret-store.js";

const temps: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "netplus-agent-secret-"));
  temps.push(dir);
  return dir;
}

function makeConfig(): AgentConfig {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    server: "http://127.0.0.1:8080",
    hostId: randomUUID(),
    hostname: "secret-test-host",
    name: "Secret Test Host",
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    controlPublicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    enrolledAt: new Date().toISOString(),
  };
}

function pemBody(pem: string): string {
  return pem
    .replace(/-----[^-]+-----/g, "")
    .replace(/\s+/g, "")
    .slice(20, 60);
}

afterEach(async () => {
  while (temps.length) await rm(temps.pop()!, { recursive: true, force: true }).catch(() => undefined);
});

describe("host-agent private key at rest", () => {
  it("never writes the Ed25519 PEM (or its body) to the config file", async () => {
    const dir = await tempDir();
    const path = join(dir, "agent.json");
    const config = makeConfig();
    await saveConfig(path, config);

    const raw = await readFile(path, "utf8");
    const onDisk = JSON.parse(raw) as AgentConfig;
    expect(raw).not.toContain("BEGIN PRIVATE KEY");
    expect(raw).not.toContain("END PRIVATE KEY");
    expect(raw).not.toContain(pemBody(config.privateKeyPem));
    expect(isEncryptedSecret(onDisk.privateKeyPem)).toBe(true);
    if (process.platform === "win32") {
      expect(onDisk.privateKeyPem.startsWith(DPAPI_PREFIX)).toBe(true);
    } else {
      expect(onDisk.privateKeyPem.startsWith(AES_GCM_PREFIX)).toBe(true);
    }

    // The public key and non-secret metadata stay readable for diagnostics.
    expect(onDisk.publicKeyPem).toBe(config.publicKeyPem);
    expect(onDisk.hostId).toBe(config.hostId);

    // The file has restrictive mode on platforms that honor POSIX bits.
    if (process.platform !== "win32") {
      const info = await stat(path);
      expect(info.mode & 0o777).toBe(0o600);
    }
  });

  it("round-trips the private key through loadConfig", async () => {
    const dir = await tempDir();
    const path = join(dir, "agent.json");
    const config = makeConfig();
    await saveConfig(path, config);
    const loaded = await loadConfig(path);
    expect(loaded?.privateKeyPem).toBe(config.privateKeyPem);
    expect(loaded?.hostId).toBe(config.hostId);
  });

  it("migrates a legacy plaintext config on load and removes the PEM from disk", async () => {
    const dir = await tempDir();
    const path = join(dir, "agent.json");
    const config = makeConfig();
    await writeFile(path, JSON.stringify(config, null, 2), "utf8");

    const loaded = await loadConfig(path);
    expect(loaded?.privateKeyPem).toBe(config.privateKeyPem);

    const raw = await readFile(path, "utf8");
    expect(raw).not.toContain("BEGIN PRIVATE KEY");
    expect(raw).not.toContain(pemBody(config.privateKeyPem));
    const onDisk = JSON.parse(raw) as AgentConfig;
    expect(isEncryptedSecret(onDisk.privateKeyPem)).toBe(true);

    // A second load, simulating a restart, still gets the usable key.
    const again = await loadConfig(path);
    expect(again?.privateKeyPem).toBe(config.privateKeyPem);
  });
});
