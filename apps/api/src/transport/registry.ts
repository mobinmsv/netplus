import type { TransportDescriptor, TransportKind } from "./types.js";

/**
 * Single source of truth for what each transport can actually do.
 *
 * Keep this file boring and pessimistic. It is consumed by admin/status
 * surfaces so a lab proof can never silently become a product claim.
 */
export const TRANSPORT_DESCRIPTORS: readonly TransportDescriptor[] = [
  {
    kind: "websocket-frames",
    status: "implemented",
    available: true,
    detail:
      "Authenticated WebSocket frame stream from the Windows host agent (JPEG/WebP stills) plus mouse, keyboard and text clipboard. This is the transport used by real sessions today.",
    evidence: "docs/WINDOWS_ACCEPTANCE_EVIDENCE.md, docs/WINDOWS_REAL_AGENT_TEST.md",
  },
  {
    kind: "webrtc",
    status: "poc-verified",
    available: false,
    detail:
      "Chromium <-> Node RTCPeerConnection with ICE/STUN/DTLS, a real 640x360 video track (12-15 fps, 46-61 ms p50 latency) and a data channel, verified in tools/webrtc-poc. Not integrated: the host agent has no encoder/RTP path and the API has no media bridge.",
    evidence: "research/transports/WEBRTC_POC_RESULTS.md, tools/webrtc-poc/results",
  },
  {
    kind: "rdp",
    status: "build-only",
    available: false,
    detail:
      "FreeRDP 3.34.2-dev0 Windows client obtained and version-probed; a process-isolated adapter can launch a configured target with the password supplied over stdin. FreeRDP renders into its own window, so this is not a browser transport, and no RDS/VM host exists here for runtime acceptance.",
    evidence: "tools/freerdp/VERSION.txt, research/transports/RDP_FREERDP.md",
  },
  {
    kind: "rdp-gateway",
    status: "build-only",
    available: false,
    detail:
      "Server-side Apache Guacamole protocol scaffold: signed one-time gateway tickets, a bounded instruction codec, the guacd RDP select/args/connect/ready handshake, policy-to-parameter mapping for clipboard/printing/audio/microphone/drive, and a fail-closed WebSocket tunnel bridge are implemented and unit-tested against a protocol-accurate fake guacd. No real guacd/RDS acceptance, no vendored browser client, and no product route are present.",
    evidence: "docs/PHASE6_RDP_DEVICE_REDIRECTION.md, tests/transport/rdp-gateway-*.test.ts",
  },
];

export function describeTransport(kind: TransportKind): TransportDescriptor {
  const found = TRANSPORT_DESCRIPTORS.find((descriptor) => descriptor.kind === kind);
  if (!found) {
    return {
      kind,
      status: "unavailable",
      available: false,
      detail: "unknown transport",
      evidence: "",
    };
  }
  return found;
}
