import { describe, expect, it } from "vitest";

import {
  encodeInstruction,
  parseInstruction,
  type GuacInstruction,
} from "../../apps/api/src/transport/rdp-gateway/guac-instruction.js";
import {
  attachGuacamoleTunnel,
  type TunnelEvent,
  type TunnelPeer,
  type TunnelSession,
} from "../../apps/api/src/transport/rdp-gateway/session-bridge.js";

class FakePeer implements TunnelPeer {
  readonly sent: string[] = [];
  closed: { code: number; reason: string } | null = null;
  bufferedAmount = 0;

  send(data: string): void {
    this.sent.push(data);
  }

  close(code: number, reason: string): void {
    this.closed = { code, reason };
  }

  instructions(): GuacInstruction[] {
    return this.sent.map((message) => parseInstruction(message));
  }
}

class FakeSession implements TunnelSession {
  readonly connectionId = "$fake";
  readonly sent: GuacInstruction[] = [];
  closed = false;
  private instructionHandlers = new Set<
    (instruction: GuacInstruction) => void
  >();
  private closeHandlers = new Set<(reason: string) => void>();

  send(elements: readonly string[]): void {
    this.sent.push({ opcode: elements[0] ?? "", args: elements.slice(1) });
  }

  close(): Promise<void> {
    this.closed = true;
    for (const handler of this.closeHandlers) handler("local_close");
    return Promise.resolve();
  }

  onInstruction(handler: (instruction: GuacInstruction) => void): () => void {
    this.instructionHandlers.add(handler);
    return () => this.instructionHandlers.delete(handler);
  }

  onClose(handler: (reason: string) => void): () => void {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  emit(instruction: GuacInstruction): void {
    for (const handler of this.instructionHandlers) handler(instruction);
  }

  remoteClose(): void {
    for (const handler of this.closeHandlers) handler("guacd_closed");
  }
}

function setup(options: Parameters<typeof attachGuacamoleTunnel>[2] = {}) {
  const peer = new FakePeer();
  const session = new FakeSession();
  const events: TunnelEvent[] = [];
  const tunnel = attachGuacamoleTunnel(peer, session, {
    uuid: "tunnel-uuid-1",
    idleMs: 60_000,
    maxMs: 120_000,
    ...options,
    onEvent: (event) => events.push(event),
  });
  return { peer, session, tunnel, events };
}

describe("Guacamole WebSocket tunnel bridge", () => {
  it("sends the tunnel UUID first and then relays guacd instructions", () => {
    const { peer, session, tunnel } = setup();
    expect(peer.instructions()[0]).toEqual({
      opcode: "",
      args: ["tunnel-uuid-1"],
    });

    session.emit({ opcode: "sync", args: ["1", "1"] });
    expect(peer.instructions().at(-1)).toEqual({
      opcode: "sync",
      args: ["1", "1"],
    });
    expect(tunnel.uuid).toBe("tunnel-uuid-1");
    tunnel.close();
  });

  it("answers browser pings itself and never forwards them to guacd", () => {
    const { peer, session, tunnel } = setup();
    tunnel.handleBrowserMessage(encodeInstruction(["", "ping", "4242"]));
    expect(session.sent).toEqual([]);
    expect(peer.instructions().at(-1)).toEqual({
      opcode: "",
      args: ["ping", "4242"],
    });
    tunnel.close();
  });

  it("forwards ordinary input and clipboard instructions to guacd", () => {
    const { session, tunnel } = setup();
    tunnel.handleBrowserMessage(encodeInstruction(["mouse", "10", "20", "0"]));
    tunnel.handleBrowserMessage(
      encodeInstruction(["clipboard", "123", "text/plain"]),
    );
    expect(session.sent).toEqual([
      { opcode: "mouse", args: ["10", "20", "0"] },
      { opcode: "clipboard", args: ["123", "text/plain"] },
    ]);
    tunnel.close();
  });

  it("rejects browser-injected handshake opcodes", () => {
    const { peer, session, tunnel, events } = setup();
    tunnel.handleBrowserMessage(encodeInstruction(["connect", "", "10.0.0.1"]));
    expect(session.sent).toEqual([]);
    expect(peer.closed?.code).toBe(1008);
    expect(events).toContainEqual({
      type: "tunnel_protocol_violation",
      detail: "reserved_client_instruction",
    });
    tunnel.close();
  });

  it("rejects unsupported parameter/USB redirection channels", () => {
    for (const opcode of ["argv", "usbconnect", "usbdata", "usbdisconnect"]) {
      const { peer, session, tunnel } = setup();
      tunnel.handleBrowserMessage(encodeInstruction([opcode, "1"]));
      expect(session.sent).toEqual([]);
      expect(peer.closed?.code).toBe(1008);
      tunnel.close();
    }
  });

  it("rejects malformed and oversized browser messages", () => {
    const { peer, tunnel, events } = setup({ maxMessageBytes: 64 });
    tunnel.handleBrowserMessage("not-an-instruction");
    expect(peer.closed?.code).toBe(1008);

    const second = setup({ maxMessageBytes: 8 });
    second.tunnel.handleBrowserMessage(
      encodeInstruction(["mouse", "1", "2", "0"]),
    );
    expect(second.peer.closed?.code).toBe(1009);
    expect(second.events).toContainEqual({
      type: "tunnel_instruction_too_large",
    });
    expect(events).toContainEqual({
      type: "tunnel_protocol_violation",
      detail: "malformed_instruction",
    });
    tunnel.close();
  });

  it("rate-limits browser instructions", () => {
    const { peer, tunnel, events } = setup({ maxInstructionsPerSecond: 2 });
    const ping = encodeInstruction(["", "ping", "1"]);
    tunnel.handleBrowserMessage(ping);
    tunnel.handleBrowserMessage(ping);
    tunnel.handleBrowserMessage(ping);
    expect(peer.closed?.code).toBe(1008);
    expect(events).toContainEqual({ type: "tunnel_rate_limited" });
  });

  it("closes on guacd backpressure", () => {
    const { peer, session, tunnel, events } = setup();
    peer.bufferedAmount = 9 * 1024 * 1024;
    session.emit({ opcode: "sync", args: ["1", "1"] });
    expect(peer.closed?.code).toBe(1013);
    expect(events).toContainEqual({ type: "tunnel_backpressure" });
    tunnel.close();
  });

  it("closes both sides on guacd error, peer close or local close", async () => {
    const first = setup();
    first.session.emit({
      opcode: "error",
      args: ["Aborted. See logs.", "515"],
    });
    expect(first.peer.closed?.code).toBe(1011);
    expect(first.session.closed).toBe(true);

    const second = setup();
    second.session.remoteClose();
    expect(second.peer.closed?.code).toBe(1000);

    const third = setup();
    await third.tunnel.close();
    expect(third.peer.closed?.code).toBe(1000);
    expect(third.session.closed).toBe(true);
  });

  it("never includes clipboard text in audit events", () => {
    const { session, events, tunnel } = setup();
    session.emit({
      opcode: "clipboard",
      args: ["1", "text/plain", "TOPSECRET"],
    });
    expect(JSON.stringify(events)).not.toContain("TOPSECRET");
    expect(JSON.stringify(events)).not.toContain("Aborted. See logs.");
    tunnel.close();
  });
});
