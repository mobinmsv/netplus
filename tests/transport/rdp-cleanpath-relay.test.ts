import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import {
  RdcCleanPathRelay,
  RdcCleanPathRelayError,
  fingerprintDer,
  type RdcCleanPathRelayTarget,
} from "../../apps/api/src/transport/rdp/rdcleanpath-relay.js";
import {
  decodeRdcCleanPathError,
  decodeRdcCleanPathResponse,
  encodeRdcCleanPathRequest,
} from "../../apps/api/src/transport/rdp/rdcleanpath.js";

const X224_REQUEST = Buffer.from("030000130ee000000000000100080003000000", "hex");
const X224_RESPONSE = Buffer.from("030000130ed000000000000100080003000000", "hex");
const CERT = readFileSync(new URL("./fixtures/rdp-test-cert.pem", import.meta.url));
const KEY = readFileSync(new URL("./fixtures/rdp-test-key.pem", import.meta.url));
const CERT_FINGERPRINT = fingerprintDer(new X509Certificate(CERT).raw);

interface FakeRdpServer {
  port: number;
  x224Requests: Buffer[];
  connections: number;
  close: () => Promise<void>;
}

async function startFakeRdpServer(): Promise<FakeRdpServer> {
  const secureContext = tls.createSecureContext({ key: KEY, cert: CERT });
  const x224Requests: Buffer[] = [];
  let connections = 0;
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    let buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4) return;
      const length = buffer.readUInt16BE(2);
      if (buffer.length < length) return;
      socket.removeListener("data", onData);
      const request = buffer.subarray(0, length);
      x224Requests.push(request);
      socket.write(X224_RESPONSE);
      const tlsSocket = new tls.TLSSocket(socket, { isServer: true, secureContext });
      tlsSocket.on("error", () => undefined);
      tlsSocket.on("data", (data: Buffer) => tlsSocket.write(Buffer.concat([Buffer.from("echo:"), data])));
    };
    socket.on("data", onData);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no server port");
  return {
    port: address.port,
    x224Requests,
    get connections() {
      return connections;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function fixture(): Promise<{
  server: FakeRdpServer;
  target: RdcCleanPathRelayTarget;
}> {
  const server = await startFakeRdpServer();
  cleanup.push(() => server.close());
  return {
    server,
    target: {
      host: "127.0.0.1",
      port: server.port,
      certificateMode: "pinned",
      certificateFingerprints: [CERT_FINGERPRINT],
    },
  };
}

function makeRelay(
  target: RdcCleanPathRelayTarget,
  options: { expectedProxyAuth?: string; send?: (data: Buffer) => void } = {},
) {
  const sent: Buffer[] = [];
  const closes: string[] = [];
  const errors: RdcCleanPathRelayError[] = [];
  const relay = new RdcCleanPathRelay({
    target,
    expectedProxyAuth: options.expectedProxyAuth ?? "ticket-abc",
    send: options.send ?? ((data) => sent.push(data)),
    onClose: (reason) => closes.push(reason),
    onError: (error) => errors.push(error),
    handshakeTimeoutMs: 5_000,
  });
  return { relay, sent, closes, errors };
}

describe("RDCleanPath WebSocket relay", () => {
  it("upgrades X.224 to TLS, returns the cert chain and relays bytes both ways", async () => {
    const { server, target } = await fixture();
    const { relay, sent, closes, errors } = makeRelay(target, { send: (data) => sent.push(data) });
    cleanup.push(async () => relay.close("test_end"));
    const request = encodeRdcCleanPathRequest({
      destination: `127.0.0.1:${server.port}`,
      proxyAuth: "ticket-abc",
      x224: X224_REQUEST,
    });
    await relay.handleClientMessage(request);
    expect(server.x224Requests).toEqual([X224_REQUEST]);
    expect(relay.established).toBe(true);
    expect(sent).toHaveLength(1);
    const response = decodeRdcCleanPathResponse(sent[0]!);
    expect(response.x224).toEqual(X224_RESPONSE);
    expect(response.serverAddr).toBe("127.0.0.1");
    expect(response.certChain[0]).toEqual(new X509Certificate(CERT).raw);
    expect(errors).toEqual([]);

    await relay.handleClientMessage(Buffer.from("ping"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent.slice(1).some((chunk) => chunk.toString() === "echo:ping")).toBe(true);
    relay.close("done");
    expect(closes).toContain("done");
  });

  it("rejects proxy_auth mismatch and destination mismatch without dialing the target", async () => {
    const { server, target } = await fixture();
    const wrongAuth = makeRelay(target);
    cleanup.push(async () => wrongAuth.relay.close("test_end"));
    await wrongAuth.relay.handleClientMessage(
      encodeRdcCleanPathRequest({
        destination: `127.0.0.1:${server.port}`,
        proxyAuth: "wrong-ticket",
        x224: X224_REQUEST,
      }),
    );
    expect(server.connections).toBe(0);
    expect(decodeRdcCleanPathError(wrongAuth.sent[0]!).error.errorCode).toBe(16384);

    const wrongDestination = makeRelay(target);
    cleanup.push(async () => wrongDestination.relay.close("test_end"));
    await wrongDestination.relay.handleClientMessage(
      encodeRdcCleanPathRequest({
        destination: "127.0.0.1:1",
        proxyAuth: "ticket-abc",
        x224: X224_REQUEST,
      }),
    );
    expect(server.connections).toBe(0);
    expect(decodeRdcCleanPathError(wrongDestination.sent[0]!).error.errorCode).toBe(16385);
  });

  it("rejects a pinned certificate fingerprint mismatch and closes TLS", async () => {
    const { server, target } = await fixture();
    const wrong = makeRelay({ ...target, certificateFingerprints: ["00".repeat(32)] });
    cleanup.push(async () => wrong.relay.close("test_end"));
    await wrong.relay.handleClientMessage(
      encodeRdcCleanPathRequest({
        destination: `127.0.0.1:${server.port}`,
        proxyAuth: "ticket-abc",
        x224: X224_REQUEST,
      }),
    );
    expect(wrong.relay.established).toBe(false);
    expect(decodeRdcCleanPathError(wrong.sent[0]!).error.errorCode).toBe(16386);
  });

  it("allows tofu targets and rejects malformed or oversized handshakes", async () => {
    const { server, target } = await fixture();
    const tofu = makeRelay({ ...target, certificateMode: "tofu", certificateFingerprints: [] });
    cleanup.push(async () => tofu.relay.close("test_end"));
    await tofu.relay.handleClientMessage(
      encodeRdcCleanPathRequest({
        destination: `127.0.0.1:${server.port}`,
        proxyAuth: "ticket-abc",
        x224: X224_REQUEST,
      }),
    );
    expect(tofu.relay.established).toBe(true);

    const bad = makeRelay(target);
    cleanup.push(async () => bad.relay.close("test_end"));
    await bad.relay.handleClientMessage(Buffer.from("not-der"));
    expect(bad.relay.established).toBe(false);
    expect(decodeRdcCleanPathError(bad.sent[0]!).error.errorCode).toBe(16387);
  });

  it("reports target unreachable as error code 103", async () => {
    const probe = net.createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
    const address = probe.address();
    if (!address || typeof address === "string") throw new Error("no port");
    const port = address.port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const { relay, sent } = makeRelay({
      host: "127.0.0.1",
      port,
      certificateMode: "tofu",
      certificateFingerprints: [],
    });
    cleanup.push(async () => relay.close("test_end"));
    await relay.handleClientMessage(
      encodeRdcCleanPathRequest({
        destination: `127.0.0.1:${port}`,
        proxyAuth: "ticket-abc",
        x224: X224_REQUEST,
      }),
    );
    expect(decodeRdcCleanPathError(sent[0]!).error.errorCode).toBe(103);
  });
});
