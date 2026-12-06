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

  it("counts delivered and skipped frames per window and resets on read", () => {
    const hub = new AgentHub();
    const slow = { readyState: 1, bufferedAmount: 512 * 1024 + 1, send: vi.fn() };
    const fast = { readyState: 1, bufferedAmount: 0, send: vi.fn() };
    hub.attachSessionClient("session-1", "host-1", slow as never);
    hub.attachSessionClient("session-1", "host-1", fast as never);

    hub.sendBinaryToSessionClients("session-1", new Uint8Array([1]));
    hub.sendBinaryToSessionClients("session-1", new Uint8Array([2]));

    expect(hub.takeSessionDeliveryStats("session-1")).toEqual({ sent: 2, dropped: 2 });
    expect(hub.takeSessionDeliveryStats("session-1")).toEqual({ sent: 0, dropped: 0 });
    expect(hub.detachSessionClient("session-1", slow as never)).toBe(1);
    expect(hub.detachSessionClient("session-1", fast as never)).toBe(0);
  });
});
