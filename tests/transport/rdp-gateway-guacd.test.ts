import { afterEach, describe, expect, it } from "vitest";

import {
  connectToGuacd,
  probeGuacdRdpArguments,
  type GuacdConnection,
} from "../../apps/api/src/transport/rdp-gateway/guacd-client.js";
import { RdpGatewayError } from "../../apps/api/src/transport/rdp-gateway/errors.js";
import {
  buildRdpConnectionParameters,
  type RdpGatewayChannelConfig,
  type RdpTargetConfig,
} from "../../apps/api/src/transport/rdp-gateway/guacd-params.js";
import type { GuacInstruction } from "../../apps/api/src/transport/rdp-gateway/guac-instruction.js";
import {
  GUACD_160_RDP_ARG_NAMES,
  startFakeGuacd,
  type FakeGuacd,
} from "../helpers/fake-guacd.js";

const FINGERPRINT =
  "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99";
const target: RdpTargetConfig = {
  id: "rdp-lab-01",
  host: "10.50.0.30",
  port: 3389,
  username: "np-user1",
  security: "nla",
  certificateMode: "pinned",
  certificateFingerprints: [FINGERPRINT],
  mode: "desktop",
  width: 1920,
  height: 1080,
  dpi: 96,
};
const config: RdpGatewayChannelConfig = {
  printing: { enabled: false, licenseAcknowledged: false },
  audioEnabled: false,
  microphoneEnabled: false,
  drive: { enabled: false, root: "" },
  allowLegacySecurity: false,
  allowTofuCertificates: false,
  timezone: "Asia/Tehran",
};
const credential = { username: "np-user1", password: "not-a-real-password" };

function built() {
  return buildRdpConnectionParameters({
    target,
    credential,
    policy: {},
    config,
    sessionId: "ses-1",
  });
}

async function nextInstruction(
  connection: GuacdConnection,
  timeoutMs = 1500,
): Promise<GuacInstruction> {
  return new Promise((resolve, reject) => {
    let done = false;
    let unsubscribe: () => void = () => undefined;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      unsubscribe();
      reject(new Error("timed out waiting for a relayed instruction"));
    }, timeoutMs);
    unsubscribe = connection.onInstruction((instruction) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // A buffered instruction can be delivered synchronously by
      // onInstruction(), before the unsubscribe function is assigned.
      queueMicrotask(() => unsubscribe());
      resolve(instruction);
    });
  });
}

async function connect(
  fake: FakeGuacd,
  overrides: Partial<Parameters<typeof connectToGuacd>[0]> = {},
) {
  const connection = built();
  return connectToGuacd({
    host: "127.0.0.1",
    port: fake.port,
    parameters: connection.parameters,
    channels: connection.channels,
    handshake: { width: 1920, height: 1080, dpi: 96 },
    timezone: "Asia/Tehran",
    connectTimeoutMs: 1000,
    ...overrides,
  });
}

let current: FakeGuacd | null = null;

afterEach(async () => {
  if (current) {
    await current.close();
    current = null;
  }
});

describe("guacd RDP handshake", () => {
  it("fails fast when the plugin lacks a required security argument", async () => {
    current = await startFakeGuacd({
      argNames: GUACD_160_RDP_ARG_NAMES.filter((name) => name !== "cert-fingerprints"),
    });
    await expect(
      connect(current, { requiredArgumentNames: ["cert-fingerprints"] }),
    ).rejects.toMatchObject({ code: "rdp_guacd_capability_missing" });
  });

  it("selects only the RDP protocol and completes args -> connect -> ready", async () => {
    current = await startFakeGuacd({
      afterReady: [{ opcode: "sync", args: ["123", "1"] }],
    });
    const connection = await connect(current);

    expect(connection.connectionId).toBe("$fake-connection");
    expect(current.received[0]).toEqual({ opcode: "select", args: ["rdp"] });
    expect(current.received.map((instruction) => instruction.opcode)).toEqual([
      "select",
      "size",
      "audio",
      "image",
      "timezone",
      "name",
      "connect",
    ]);

    const connectInstruction = current.received.find(
      (instruction) => instruction.opcode === "connect",
    );
    expect(connectInstruction?.args[0]).toBe("");
    expect(current.connectValues).toHaveLength(GUACD_160_RDP_ARG_NAMES.length);
    const index = (name: string) => GUACD_160_RDP_ARG_NAMES.indexOf(name);
    expect(current.connectValues[index("hostname")]).toBe("10.50.0.30");
    expect(current.connectValues[index("port")]).toBe("3389");
    expect(current.connectValues[index("username")]).toBe("np-user1");
    expect(current.connectValues[index("password")]).toBe(
      "not-a-real-password",
    );
    expect(current.connectValues[index("security")]).toBe("nla");
    expect(current.connectValues[index("ignore-cert")]).toBe("false");
    expect(current.connectValues[index("disable-auth")]).toBe("false");
    expect(current.connectValues[index("enable-drive")]).toBe("false");
    expect(current.connectValues[index("unknown-parameter")]).toBeUndefined();

    expect(await nextInstruction(connection)).toEqual({
      opcode: "sync",
      args: ["123", "1"],
    });
    await connection.close();
  });

  it("relays browser instructions to guacd", async () => {
    current = await startFakeGuacd();
    const connection = await connect(current);
    connection.send(["mouse", "10", "20", "0"]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(current.received.at(-1)).toEqual({
      opcode: "mouse",
      args: ["10", "20", "0"],
    });
    await connection.close();
  });

  it("fails closed when guacd does not send args", async () => {
    current = await startFakeGuacd({ fail: "timeout" });
    await expect(
      connect(current, { connectTimeoutMs: 150 }),
    ).rejects.toMatchObject({
      code: "rdp_guacd_timeout",
    });
  });

  it("fails closed when guacd omits required RDP parameters", async () => {
    current = await startFakeGuacd({ fail: "malformed_args" });
    await expect(connect(current)).rejects.toMatchObject({
      code: "rdp_guacd_protocol_error",
    });
  });

  it("preserves a guacd error status without exposing its message", async () => {
    current = await startFakeGuacd({ fail: "error", errorStatus: 0x0203 });
    await expect(connect(current)).rejects.toMatchObject({
      code: "rdp_connect_failed",
      guacdStatus: 0x0203,
    });
    try {
      await connect(current);
    } catch (error) {
      expect((error as RdpGatewayError).message).not.toContain(
        "fake connect failure",
      );
    }
  });

  it("fails closed when guacd is unreachable", async () => {
    current = await startFakeGuacd();
    const port = current.port;
    await current.close();
    current = null;
    await expect(
      connectToGuacd({
        host: "127.0.0.1",
        port,
        parameters: built().parameters,
        channels: built().channels,
        handshake: { width: 1920, height: 1080, dpi: 96 },
        connectTimeoutMs: 500,
      }),
    ).rejects.toMatchObject({ code: "rdp_guacd_unavailable" });
  });

  it("probes the RDP argument list without attempting an RDP connection", async () => {
    current = await startFakeGuacd();
    const probe = await probeGuacdRdpArguments({
      host: "127.0.0.1",
      port: current.port,
      timeoutMs: 1000,
    });
    expect(probe.argumentNames).toContain("hostname");
    expect(probe.supports).toEqual({
      printing: true,
      audioOutput: true,
      microphone: true,
      drive: true,
      certificateFingerprints: true,
      multiMonitor: false,
    });
    expect(current.received.map((instruction) => instruction.opcode)).toEqual([
      "select",
    ]);
  });
});
