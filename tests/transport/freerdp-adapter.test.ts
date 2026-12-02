import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import {
  buildFreeRdpArgs,
  probeFreeRdpVersion,
  redactFreeRdpArgs,
  startFreeRdp,
  TransportUnavailableError,
  type FreeRdpTargetInput,
} from "../../apps/api/src/transport/index.js";

const BINARY = resolve(process.cwd(), "tools/freerdp/sdl-freerdp.exe");
const FAKE_PASSWORD = "fake-passphrase-not-real-42";

const target = {
  host: "127.0.0.1",
  port: 3399,
  username: "probe",
  domain: "NP",
  width: 1280,
  height: 720,
} as const;

describe("FreeRDP target validation", () => {
  it("builds an argv that never carries the password", () => {
    const args = buildFreeRdpArgs({ ...target, password: FAKE_PASSWORD } as unknown as FreeRdpTargetInput);
    expect(args.join(" ")).not.toContain(FAKE_PASSWORD);
    expect(args).toContain("-from-stdin");
    expect(args).toContain("-v:127.0.0.1:3399");
    expect(args).toContain("-u:probe");
    expect(args).toContain("-d:NP");
    expect(args.some((arg) => /^[-/]p:/i.test(arg))).toBe(false);
  });

  it("rejects extra arguments that would override managed credentials", () => {
    expect(() => buildFreeRdpArgs({ ...target, extraArgs: ["-p:leak"] })).toThrow();
    expect(() => buildFreeRdpArgs({ ...target, extraArgs: ["/v:evil.example:3389"] })).toThrow();
    expect(() => buildFreeRdpArgs({ ...target, extraArgs: ["-args-from:file.rdp"] })).toThrow();
    expect(() => buildFreeRdpArgs({ ...target, extraArgs: ["-gfx:AVC444"] })).not.toThrow();
  });

  it("rejects hosts with whitespace or control characters", () => {
    expect(() => buildFreeRdpArgs({ ...target, host: "bad host" })).toThrow();
    expect(() => buildFreeRdpArgs({ ...target, host: "host\r\n-p:x" })).toThrow();
  });

  it("redacts credential-style arguments", () => {
    const redacted = redactFreeRdpArgs(["-v:host:3389", "-p:hunter2", "/p:hunter3", "-u:probe"]);
    expect(redacted.join(" ")).not.toContain("hunter");
    expect(redacted[0]).toBe("-v:host:3389");
  });

  it("fails closed when the binary is missing", () => {
    expect(() =>
      startFreeRdp({ binaryPath: resolve(process.cwd(), "tools/freerdp/does-not-exist.exe"), target, password: "x" }),
    ).toThrowError(TransportUnavailableError);
  });
});

describe.skipIf(!existsSync(BINARY))("FreeRDP binary probe (tools/freerdp/sdl-freerdp.exe)", () => {
  it("reports a FreeRDP 3.x version", async () => {
    const version = await probeFreeRdpVersion(BINARY);
    expect(version).toMatch(/^3\.\d+\.\d+/);
  });
});

// Launching the GUI client takes ~20 s because FreeRDP waits out its connect
// timeout, so it is opt-in like the repo's other real-Windows suites:
//   $env:NETPLUS_FREERDP_LAUNCH_TEST="1"; npx vitest run tests/transport
const RUN_LAUNCH_TEST = process.env.NETPLUS_FREERDP_LAUNCH_TEST === "1" && existsSync(BINARY);

describe.skipIf(!RUN_LAUNCH_TEST)("FreeRDP process launch (opt-in, no RDS host)", () => {
  it("launches a dead target, reads the password from stdin and never leaks it", async () => {
    const handle = startFreeRdp({
      binaryPath: BINARY,
      target: { ...target, extraArgs: ["-timeout:3000"] },
      password: FAKE_PASSWORD,
    });
    const exit = await handle.waitForExit(40_000);

    expect(handle.args.join(" ")).not.toContain(FAKE_PASSWORD);
    expect(exit.stderr).not.toContain(FAKE_PASSWORD);
    expect(exit.stderr.length).toBeGreaterThan(0);
    expect(exit.stderr.toLowerCase()).toMatch(/connect|failed|error/);
    expect(handle.running).toBe(false);
  });
});
