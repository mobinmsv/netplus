import { describe, expect, it } from "vitest";

import { RdpGatewayError } from "../../apps/api/src/transport/rdp-gateway/errors.js";
import {
  buildConnectValues,
  buildRdpConnectionParameters,
  DISABLED_RDP_POLICY,
  drivePathForSession,
  normalizeCertificateFingerprint,
  parseRdpPolicy,
  parseRdpTarget,
  type RdpGatewayChannelConfig,
  type RdpTargetConfig,
} from "../../apps/api/src/transport/rdp-gateway/guacd-params.js";

const FINGERPRINT =
  "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99";

const target: RdpTargetConfig = {
  id: "rdp-lab-01",
  host: "10.50.0.30",
  port: 3389,
  username: "np-user1",
  domain: "NPLAB",
  security: "nla",
  certificateMode: "pinned",
  certificateFingerprints: [FINGERPRINT],
  mode: "desktop",
  width: 1921,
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

const credential = {
  username: "np-user1",
  password: "not-a-real-password",
  domain: "NPLAB",
};

describe("RDP target and policy validation", () => {
  it("normalizes certificate fingerprints and rounds width to a multiple of four", () => {
    expect(
      normalizeCertificateFingerprint(
        FINGERPRINT.replace(/:/g, "").toLowerCase(),
      ),
    ).toBe(FINGERPRINT);
    expect(
      parseRdpTarget({ ...target, certificateFingerprints: [FINGERPRINT] })
        .width,
    ).toBe(1920);
  });

  it("requires pinned fingerprints and rejects a browser-style URL host", () => {
    expect(() =>
      parseRdpTarget({ ...target, certificateFingerprints: [] }),
    ).toThrow(/fingerprint/);
    expect(() =>
      parseRdpTarget({ ...target, host: "https://10.50.0.30" }),
    ).toThrow(RdpGatewayError);
    expect(() =>
      parseRdpTarget({ ...target, host: "10.50.0.30\r\n-p:x" }),
    ).toThrow(RdpGatewayError);
  });

  it("defaults an absent policy to all channels disabled", () => {
    expect(parseRdpPolicy(undefined)).toEqual(DISABLED_RDP_POLICY);
    expect(parseRdpPolicy({})).toEqual(DISABLED_RDP_POLICY);
  });

  it("denies malformed, multi-monitor and recording policies instead of widening", () => {
    expect(() => parseRdpPolicy({ clipboard: "yes" })).toThrow(/clipboard/);
    expect(() => parseRdpPolicy({ fileTransfer: "everything" })).toThrow(
      /file transfer/,
    );
    expect(() => parseRdpPolicy({ audio: "true" })).toThrow(/audio/);
    expect(() => parseRdpPolicy({ multiMonitor: true })).toThrow(
      /multi-monitor/,
    );
    expect(() => parseRdpPolicy({ sessionRecording: true })).toThrow(
      /recording/,
    );
  });

  it("rejects legacy RDP security unless explicitly enabled for an isolated lab", () => {
    expect(() =>
      buildRdpConnectionParameters({
        target: { ...target, security: "rdp" },
        credential,
        policy: {},
        config,
        sessionId: "ses-1",
      }),
    ).toThrow(/legacy RDP security/);
    const built = buildRdpConnectionParameters({
      target: { ...target, security: "rdp" },
      credential,
      policy: {},
      config: { ...config, allowLegacySecurity: true },
      sessionId: "ses-1",
    });
    expect(built.parameters.security).toBe("rdp");
  });

  it("refuses certificate TOFU without an explicit lab opt-in", () => {
    expect(() =>
      buildRdpConnectionParameters({
        target: {
          ...target,
          certificateMode: "tofu",
          certificateFingerprints: [],
        },
        credential,
        policy: {},
        config,
        sessionId: "ses-1",
      }),
    ).toThrow(/TOFU/);
  });
});

describe("RDP channel parameters", () => {
  it("sets safe defaults and never trusts a certificate or disables auth", () => {
    const built = buildRdpConnectionParameters({
      target,
      credential,
      policy: {},
      config,
      sessionId: "ses-1",
    });
    expect(built.parameters).toMatchObject({
      hostname: "10.50.0.30",
      port: "3389",
      username: "np-user1",
      domain: "NPLAB",
      security: "nla",
      width: "1920",
      height: "1080",
      dpi: "96",
      "ignore-cert": "false",
      "cert-tofu": "false",
      "cert-fingerprints": `sha256:${FINGERPRINT}`,
      "disable-auth": "false",
      "disable-audio": "true",
      "enable-audio-input": "false",
      "enable-printing": "false",
      "enable-drive": "false",
      "disable-copy": "true",
      "disable-paste": "true",
      "resize-method": "display-update",
      "client-name": "NetPlus",
      timezone: "Asia/Tehran",
    });
    expect(built.channels).toEqual({
      clipboard: "disabled",
      fileTransfer: "disabled",
      printing: false,
      audio: false,
      microphone: false,
      drive: false,
    });
  });

  it("maps clipboard direction to disable-copy/disable-paste", () => {
    const cases = [
      ["disabled", "true", "true"],
      ["read", "false", "true"],
      ["write", "true", "false"],
      ["readwrite", "false", "false"],
    ] as const;
    for (const [clipboard, copy, paste] of cases) {
      const built = buildRdpConnectionParameters({
        target,
        credential,
        policy: { clipboard },
        config,
        sessionId: "ses-1",
      });
      expect(built.parameters["disable-copy"]).toBe(copy);
      expect(built.parameters["disable-paste"]).toBe(paste);
    }
  });

  it("enables printing only when deployment, licence acknowledgement and policy all allow it", () => {
    const policy = { printing: true };
    const disabled = buildRdpConnectionParameters({
      target,
      credential,
      policy,
      config,
      sessionId: "ses-1",
    });
    expect(disabled.parameters["enable-printing"]).toBe("false");
    expect(disabled.parameters["printer-name"]).toBeUndefined();

    const enabled = buildRdpConnectionParameters({
      target,
      credential,
      policy,
      config: {
        ...config,
        printing: { enabled: true, licenseAcknowledged: true },
      },
      sessionId: "ses-1",
    });
    expect(enabled.parameters["enable-printing"]).toBe("true");
    expect(enabled.parameters["printer-name"]).toBe("NetPlus PDF");
    expect(enabled.channels.printing).toBe(true);
  });

  it("enables audio output and microphone only when both deployment and policy allow", () => {
    const policy = { audio: true, microphone: true };
    const disabled = buildRdpConnectionParameters({
      target,
      credential,
      policy,
      config,
      sessionId: "ses-1",
    });
    expect(disabled.parameters["disable-audio"]).toBe("true");
    expect(disabled.parameters["enable-audio-input"]).toBe("false");

    const enabled = buildRdpConnectionParameters({
      target,
      credential,
      policy,
      config: { ...config, audioEnabled: true, microphoneEnabled: true },
      sessionId: "ses-1",
    });
    expect(enabled.parameters["disable-audio"]).toBe("false");
    expect(enabled.parameters["enable-audio-input"]).toBe("true");
    expect(enabled.channels.audio).toBe(true);
    expect(enabled.channels.microphone).toBe(true);
  });

  it("creates a confined per-session drive path and direction controls", () => {
    const driveConfig = {
      ...config,
      drive: { enabled: true, root: "/var/lib/netplus/drive" },
    };
    const uploadOnly = buildRdpConnectionParameters({
      target,
      credential,
      policy: { fileTransfer: "upload" },
      config: driveConfig,
      sessionId: "ses-abc",
    });
    expect(uploadOnly.parameters).toMatchObject({
      "enable-drive": "true",
      "drive-name": "NetPlus Session",
      "drive-path": "/var/lib/netplus/drive/ses-abc",
      "create-drive-path": "false",
      "disable-download": "true",
      "disable-upload": "false",
    });
    expect(uploadOnly.channels.drive).toBe(true);

    const downloadOnly = buildRdpConnectionParameters({
      target,
      credential,
      policy: { fileTransfer: "download" },
      config: driveConfig,
      sessionId: "ses-abc",
    });
    expect(downloadOnly.parameters["disable-download"]).toBe("false");
    expect(downloadOnly.parameters["disable-upload"]).toBe("true");
  });

  it("rejects an unsafe drive root or session id instead of escaping the root", () => {
    expect(() => drivePathForSession("/", "ses-1")).toThrow(
      /absolute, confined/,
    );
    expect(() =>
      drivePathForSession("/var/lib/netplus/../etc", "ses-1"),
    ).toThrow(/traversal/);
    expect(() =>
      drivePathForSession("/var/lib/netplus/drive", "../ses-1"),
    ).toThrow(/session id/);
    expect(() =>
      buildRdpConnectionParameters({
        target,
        credential,
        policy: { fileTransfer: "both" },
        config: { ...config, drive: { enabled: true, root: "" } },
        sessionId: "ses-1",
      }),
    ).toThrow(/without a drive root/);
  });

  it("maps RemoteApp parameters without inventing desktop fields", () => {
    const built = buildRdpConnectionParameters({
      target: {
        ...target,
        mode: "remoteapp",
        remoteApp: {
          program: "||notepad",
          directory: "C:\\Windows",
          args: "/a",
        },
      },
      credential,
      policy: {},
      config,
      sessionId: "ses-1",
    });
    expect(built.parameters).toMatchObject({
      "remote-app": "||notepad",
      "remote-app-dir": "C:\\Windows",
      "remote-app-args": "/a",
    });
  });

  it("does not include browser-supplied or unrecognized parameters", () => {
    const built = buildRdpConnectionParameters({
      target,
      credential,
      policy: {},
      config,
      sessionId: "ses-1",
    });
    expect(built.parameters["drive-path"]).toBeUndefined();
    expect(built.parameters["printer-name"]).toBeUndefined();
    expect(built.parameters.recording).toBeUndefined();
  });
});

describe("guacd args mapping", () => {
  const built = buildRdpConnectionParameters({
    target,
    credential,
    policy: {},
    config,
    sessionId: "ses-1",
  });

  it("returns values in guacd's advertised order and fills unknown parameters with empty strings", () => {
    const values = buildConnectValues(
      [
        "hostname",
        "port",
        "username",
        "password",
        "security",
        "width",
        "height",
        "disable-audio",
        "enable-printing",
        "enable-drive",
        "new-param",
      ],
      built.parameters,
      built.channels,
    );
    expect(values).toEqual([
      "10.50.0.30",
      "3389",
      "np-user1",
      "not-a-real-password",
      "nla",
      "1920",
      "1080",
      "true",
      "false",
      "false",
      "",
    ]);
  });

  it("fails closed when guacd omits a required parameter", () => {
    expect(() =>
      buildConnectValues(
        ["hostname", "port"],
        built.parameters,
        built.channels,
      ),
    ).toThrow(/did not advertise the required/);
  });

  it("fails closed on duplicate argument names", () => {
    expect(() =>
      buildConnectValues(
        [
          "hostname",
          "hostname",
          "port",
          "username",
          "password",
          "security",
          "width",
          "height",
          "disable-audio",
          "enable-printing",
          "enable-drive",
        ],
        built.parameters,
        built.channels,
      ),
    ).toThrow(/duplicate/);
  });

  it("fails closed when a requested channel is not advertised by guacd", () => {
    const args = [
      "hostname",
      "port",
      "username",
      "password",
      "security",
      "width",
      "height",
      "disable-audio",
      "enable-printing",
      "enable-drive",
    ];
    expect(() =>
      buildConnectValues(args, built.parameters, {
        ...built.channels,
        microphone: true,
      }),
    ).toThrow(/microphone/);
    expect(() =>
      buildConnectValues(args, built.parameters, {
        ...built.channels,
        drive: true,
      }),
    ).toThrow(/drive/);
  });
});
