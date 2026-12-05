import { describe, expect, it, vi } from "vitest";
import { AgentHub } from "../../apps/api/src/services/agent-hub.js";

describe("agent hub frame backpressure", () => {
  it("drops frames for a client whose socket queue is already deep", () => {
    const hub = new AgentHub();
    const slowSend = vi.fn();
    const fastSend = vi.fn();
    const slow = { readyState: 1, bufferedAmount: 512 * 1024 + 1, send: slowSend };
    const fast = { readyState: 1, bufferedAmount: 0, send: fastSend };
    hub.attachSessionClient("session-1", "host-1", slow as never);
    hub.attachSessionClient("session-1", "host-1", fast as never);

    hub.sendBinaryToSessionClients("session-1", new Uint8Array([1, 2, 3]));

    expect(slowSend).not.toHaveBeenCalled();
    expect(fastSend).toHaveBeenCalledTimes(1);
  });
});
