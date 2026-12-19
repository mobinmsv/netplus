import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  NETWORK_SETTINGS_CODES,
  NetworkSettingsError,
  defaultNetworkSettings,
  validateNetworkSettings,
} from "@netplus/shared";
import {
  NetworkConfigFileAdapter,
  applyNetworkSettings,
  createNetworkApplyAdapterFromEnv,
  mergeNetworkConfigText,
} from "../../apps/api/src/services/network-settings.js";

const directories: string[] = [];

async function tempDir(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "netplus-network-settings-"));
  directories.push(directory);
  return directory;
}

function settings(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    bindMode: "loopback",
    httpPort: 8080,
    tlsPort: null,
    publicOrigin: "http://localhost:8080",
    firewallOptIn: false,
    ...overrides,
  };
}

function expectCode(run: () => unknown, code: string): void {
  try {
    run();
    throw new Error("expected a NetworkSettingsError");
  } catch (error) {
    expect(error).toBeInstanceOf(NetworkSettingsError);
    expect((error as NetworkSettingsError).code).toBe(code);
  }
}

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("network settings validation", () => {
  it("accepts a loopback plan and normalizes the origin to scheme://host:port", () => {
    const result = validateNetworkSettings(
      settings({ publicOrigin: "HTTP://127.0.0.1:8080/" }),
    );
    expect(result.bindMode).toBe("loopback");
    expect(result.publicOrigin).toBe("http://127.0.0.1:8080");
  });

  it("accepts a LAN plan with a real hostname and TLS port", () => {
    const result = validateNetworkSettings(
      settings({
        bindMode: "lan",
        httpPort: 8080,
        tlsPort: 8443,
        publicOrigin: "https://remote.example.com",
        firewallOptIn: true,
      }),
    );
    expect(result.bindMode).toBe("lan");
    expect(result.tlsPort).toBe(8443);
    expect(result.firewallOptIn).toBe(true);
  });

  it("rejects a loopback mode with a LAN origin and a LAN mode with localhost or a wildcard", () => {
    expectCode(
      () =>
        validateNetworkSettings(
          settings({
            bindMode: "loopback",
            publicOrigin: "https://remote.example.com",
          }),
        ),
      NETWORK_SETTINGS_CODES.originLoopbackMismatch,
    );
    expectCode(
      () =>
        validateNetworkSettings(
          settings({ bindMode: "lan", publicOrigin: "http://localhost:8080" }),
        ),
      NETWORK_SETTINGS_CODES.originLoopbackMismatch,
    );
    expectCode(
      () =>
        validateNetworkSettings(
          settings({ bindMode: "lan", publicOrigin: "http://0.0.0.0:8080" }),
        ),
      NETWORK_SETTINGS_CODES.originLoopbackMismatch,
    );
  });

  it("rejects credentials, paths and non-http schemes in the public origin", () => {
    expectCode(
      () =>
        validateNetworkSettings(
          settings({ publicOrigin: "http://user:pass@localhost:8080" }),
        ),
      NETWORK_SETTINGS_CODES.originCredentials,
    );
    expectCode(
      () =>
        validateNetworkSettings(
          settings({ publicOrigin: "http://localhost:8080/portal" }),
        ),
      NETWORK_SETTINGS_CODES.originPath,
    );
    expectCode(
      () =>
        validateNetworkSettings(
          settings({ publicOrigin: "ftp://localhost:8080" }),
        ),
      NETWORK_SETTINGS_CODES.originInvalid,
    );
  });

  it("rejects equal HTTP/TLS ports and out-of-range ports", () => {
    expectCode(
      () =>
        validateNetworkSettings(settings({ httpPort: 8443, tlsPort: 8443 })),
      NETWORK_SETTINGS_CODES.portConflict,
    );
    expectCode(
      () => validateNetworkSettings(settings({ httpPort: 0 })),
      NETWORK_SETTINGS_CODES.invalid,
    );
    expectCode(
      () => validateNetworkSettings(settings({ tlsPort: 70000 })),
      NETWORK_SETTINGS_CODES.invalid,
    );
  });

  it("derives honest defaults from the runtime environment", () => {
    expect(
      defaultNetworkSettings({
        host: "127.0.0.1",
        port: 8080,
        publicOrigin: "http://127.0.0.1:5173",
      }),
    ).toEqual({
      bindMode: "loopback",
      httpPort: 8080,
      tlsPort: null,
      publicOrigin: "http://127.0.0.1:5173",
      firewallOptIn: false,
    });
    expect(
      defaultNetworkSettings({
        host: "0.0.0.0",
        port: 8080,
        publicOrigin: "https://remote.example.com",
      }).bindMode,
    ).toBe("lan");
  });
});

describe("network config file adapter", () => {
  it("writes only managed keys, preserves unknown keys and secrets, and backs up the previous file", async () => {
    const directory = await tempDir();
    const path = join(directory, "network.env");
    const original = [
      "# deployment file",
      "SESSION_SECRET=keep-this-secret",
      "HOST=127.0.0.1",
      "PORT=8080",
      "",
    ].join("\r\n");
    await writeFile(path, original, "utf8");

    const adapter = new NetworkConfigFileAdapter(path);
    const result = await adapter.apply(
      validateNetworkSettings(
        settings({
          bindMode: "lan",
          httpPort: 8443,
          tlsPort: 9443,
          publicOrigin: "https://remote.example.com",
          firewallOptIn: true,
        }),
      ),
    );

    const written = await readFile(path, "utf8");
    expect(written).toContain("# deployment file");
    expect(written).toContain("SESSION_SECRET=keep-this-secret");
    expect(written).toContain("HOST=0.0.0.0");
    expect(written).toContain("PORT=8443");
    expect(written).toContain("NETPLUS_TLS_PORT=9443");
    expect(written).toContain("PUBLIC_ORIGIN=https://remote.example.com");
    expect(written).toContain("NETPLUS_BIND_MODE=lan");
    expect(written).toContain("NETPLUS_FIREWALL_OPT_IN=true");
    // No managed key is duplicated by the merge.
    expect(written.match(/^PORT=/gm)).toHaveLength(1);
    expect(result.changedKeys).toEqual(
      expect.arrayContaining([
        "bindMode",
        "httpPort",
        "publicOrigin",
        "firewallOptIn",
      ]),
    );
    expect(result.backupPath).toBe(`${path}.netplus-backup`);
    expect(await readFile(`${path}.netplus-backup`, "utf8")).toBe(original);
  });

  it("rolls back to the exact previous file and fails closed without a backup", async () => {
    const directory = await tempDir();
    const path = join(directory, "network.env");
    const original =
      "HOST=127.0.0.1\nPORT=8080\nPUBLIC_ORIGIN=http://localhost:8080\n";
    await writeFile(path, original, "utf8");

    const adapter = new NetworkConfigFileAdapter(path);
    await adapter.apply(
      validateNetworkSettings(
        settings({
          bindMode: "lan",
          httpPort: 8443,
          publicOrigin: "https://remote.example.com",
        }),
      ),
    );
    await adapter.rollback();
    expect(await readFile(path, "utf8")).toBe(original);

    const freshPath = join(directory, "fresh.env");
    const fresh = new NetworkConfigFileAdapter(freshPath);
    await expect(fresh.rollback()).rejects.toMatchObject({
      code: NETWORK_SETTINGS_CODES.rollbackUnavailable,
    });
  });

  it("creates a new file with managed keys and reports all fields as changed", async () => {
    const directory = await tempDir();
    const path = join(directory, "nested", "network.env");
    const adapter = new NetworkConfigFileAdapter(path);
    const result = await adapter.apply(validateNetworkSettings(settings()));
    expect(result.backupPath).toBeNull();
    const written = await readFile(path, "utf8");
    expect(written).toContain("HOST=127.0.0.1");
    expect(written).toContain("PORT=8080");
    expect(result.changedKeys).toEqual(
      expect.arrayContaining(["bindMode", "httpPort", "publicOrigin"]),
    );
  });

  it("merges text without touching unmanaged lines", () => {
    const merged = mergeNetworkConfigText(
      "# c\nA=1\nPORT=1\nSESSION_SECRET=s\n",
      validateNetworkSettings(settings({ httpPort: 8080 })),
    );
    expect(merged).toContain("# c\nA=1");
    expect(merged).toContain("PORT=8080");
    expect(merged).toContain("SESSION_SECRET=s");
    expect(merged).toContain("HOST=127.0.0.1");
  });

  it("is opt-in through NETPLUS_NETWORK_CONFIG_FILE only", () => {
    expect(createNetworkApplyAdapterFromEnv({})).toBeNull();
    expect(
      createNetworkApplyAdapterFromEnv({ NETPLUS_NETWORK_CONFIG_FILE: "  " }),
    ).toBeNull();
    const adapter = createNetworkApplyAdapterFromEnv({
      NETPLUS_NETWORK_CONFIG_FILE: "C:\\NetPlus\\network.env",
    });
    expect(adapter?.describe()).toEqual({
      kind: "config-file",
      path: "C:\\NetPlus\\network.env",
    });
  });

  it("applies the persisted view (updatedAt/updatedBy ignored) without NETWORK_SETTINGS_INVALID", async () => {
    const directory = await tempDir();
    const path = join(directory, "network.env");
    const adapter = new NetworkConfigFileAdapter(path);
    const view = {
      ...validateNetworkSettings(settings({ httpPort: 8443 })),
      updatedAt: "2026-12-19T10:00:00.000Z",
      updatedBy: "admin@netplus.local",
    };
    const result = await applyNetworkSettings(adapter, view);
    expect(result.changedKeys).toContain("httpPort");
    const written = await readFile(path, "utf8");
    expect(written).toContain("PORT=8443");
    expect(written).not.toContain("updatedAt");
  });
});
