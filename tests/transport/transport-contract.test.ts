import { describe, expect, it } from "vitest";

import {
  describeTransport,
  TransportUnavailableError,
  WebRtcTransport,
  WebSocketFrameTransport,
  type InputEvent,
  type TransportContext,
} from "../../apps/api/src/transport/index.js";

const context: TransportContext = {
  sessionId: "session-1",
  hostId: "host-1",
  appId: "app-1",
  userId: "user-1",
};

describe("WebSocketFrameTransport", () => {
  it("adapts the shipping frame channel and forwards input", async () => {
    const sent: InputEvent[] = [];
    let closed: string | null = null;
    const transport = new WebSocketFrameTransport(() => ({
      send: (event) => {
        sent.push(event);
      },
      close: (reason) => {
        closed = reason;
      },
      metrics: () => ({ fps: 14, bitrateKbps: 51 }),
    }));

    expect(transport.state).toBe("idle");
    expect(transport.capabilities.video).toBe("frame-stream");
    await transport.start(context);
    expect(transport.state).toBe("ready");

    await transport.sendInput({ type: "pointer", action: "move", x: 10, y: 20 });
    await transport.sendInput({ type: "key", action: "down", code: "KeyA" });
    expect(sent).toHaveLength(2);
    expect(transport.metrics().fps).toBe(14);

    await transport.close("test");
    expect(transport.state).toBe("closed");
    expect(closed).toBe("test");
  });

  it("refuses input before start", async () => {
    const transport = new WebSocketFrameTransport(() => ({ send: () => {} }));
    await expect(transport.sendInput({ type: "key", action: "up", code: "KeyA" })).rejects.toBeInstanceOf(
      TransportUnavailableError,
    );
  });
});

describe("WebRtcTransport", () => {
  it("points direct WebRTC start at the authenticated session bridge", async () => {
    const transport = new WebRtcTransport();
    expect(transport.capabilities.video).toBe("media-track");
    await expect(transport.start(context)).rejects.toMatchObject({ code: "webrtc_requires_session_gateway" });
    expect(transport.state).toBe("failed");
  });
});

describe("transport registry honesty", () => {
  it("marks only the WebSocket frame stream as available", () => {
    expect(describeTransport("websocket-frames")).toMatchObject({ status: "implemented", available: true });
    expect(describeTransport("webrtc")).toMatchObject({ status: "implemented", available: false });
    expect(describeTransport("rdp")).toMatchObject({ status: "build-only", available: false });
    expect(describeTransport("rdp-gateway")).toMatchObject({ status: "build-only", available: false });
  });
});
