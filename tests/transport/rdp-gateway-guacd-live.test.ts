/**
 * Opt-in live guacd protocol probe.
 *
 * It is skipped unless NETPLUS_GUACD_LIVE=1. It proves the real guacd RDP
 * plugin advertises the channel parameters this gateway intends to use. It does
 * NOT connect to an RDS host, authenticate, render, print, play audio, use a
 * microphone or mount a drive. Those remain lab acceptance gates.
 *
 * Example:
 *   $env:NETPLUS_GUACD_LIVE="1"
 *   $env:NETPLUS_GUACD_HOST="127.0.0.1"
 *   $env:NETPLUS_GUACD_PORT="4822"
 *   npx vitest run tests/transport/rdp-gateway-guacd-live.test.ts
 */
import { describe, expect, it } from "vitest";

import { probeGuacdRdpArguments } from "../../apps/api/src/transport/rdp-gateway/guacd-client.js";

const LIVE = process.env.NETPLUS_GUACD_LIVE === "1";
const HOST = process.env.NETPLUS_GUACD_HOST ?? "127.0.0.1";
const PORT = Number(process.env.NETPLUS_GUACD_PORT ?? "4822");

describe.skipIf(!LIVE)("live guacd RDP plugin probe", () => {
  it("advertises the RDP parameters needed by the gateway", async () => {
    const probe = await probeGuacdRdpArguments({
      host: HOST,
      port: PORT,
      timeoutMs: 5_000,
    });
    expect(probe.argumentNames).toContain("hostname");
    expect(probe.argumentNames).toContain("security");
    expect(probe.argumentNames).toContain("cert-fingerprints");
    expect(probe.supports).toMatchObject({
      printing: true,
      audioOutput: true,
      microphone: true,
      drive: true,
      multiMonitor: false,
    });
  });
});
