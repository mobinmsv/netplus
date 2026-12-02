/**
 * Node-level proofs that do not need a browser:
 *   1. the I420 barcode latency mechanism round-trips correctly
 *   2. the local STUN server answers a real RFC 5389 binding request
 *   3. werift performs a real ICE + DTLS + SCTP handshake peer-to-peer
 *
 * Run: npm test  (node --test)
 */
import test from "node:test";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import { RTCPeerConnection } from "werift";

import { createTestPattern, decodeBits, unwrapLatency } from "../src/testpattern.mjs";
import { createStunServer } from "../src/stun-server.mjs";

test("I420 test pattern carries a decodable timestamp barcode", () => {
  const pattern = createTestPattern({ width: 640, height: 360 });
  const timestamp = 1796239000123;
  const frame = pattern.render(timestamp);

  assert.equal(frame.data.byteLength, 640 * 360 + 2 * 320 * 180);

  const sample = (x, y) => frame.data[y * 640 + x];
  const stamp = decodeBits(sample, {
    width: 640,
    blockW: pattern.barcode.blockW,
    stripY: pattern.barcode.stripY,
    stripH: pattern.barcode.stripH,
  });

  assert.equal(stamp, timestamp % 65536);
  assert.equal(unwrapLatency(stamp, (timestamp + 42) % 65536), 42);
});

test("STUN binding server returns a valid XOR-MAPPED-ADDRESS", async () => {
  const server = createStunServer({ port: 34781, host: "127.0.0.1" });
  await server.start();
  try {
    const socket = dgram.createSocket("udp4");
    const transactionId = Buffer.from("0123456789abcdef01234567", "hex");
    const request = Buffer.alloc(20);
    request.writeUInt16BE(0x0001, 0); // binding request
    request.writeUInt16BE(0, 2); // no attributes
    request.writeUInt32BE(0x2112a442, 4);
    transactionId.copy(request, 8);

    const response = await new Promise((resolve, reject) => {
      socket.once("message", resolve);
      socket.once("error", reject);
      socket.send(request, 34781, "127.0.0.1");
      setTimeout(() => reject(new Error("STUN timeout")), 3000).unref();
    });
    socket.close();

    assert.equal(response.readUInt16BE(0), 0x0101);
    assert.equal(response.readUInt32BE(4), 0x2112a442);
    assert.deepEqual(response.subarray(8, 20), transactionId);
    assert.equal(response.readUInt16BE(20), 0x0020);
    assert.equal(response.readUInt8(25), 0x01);

    const mappedPort = response.readUInt16BE(26) ^ (0x2112a442 >>> 16);
    assert.ok(mappedPort > 0);
    assert.equal(server.stats.requests, 1);
    assert.equal(server.stats.responses, 1);

    // Local IPv4 must be XOR-decoded with the magic cookie.
    const cookie = Buffer.alloc(4);
    cookie.writeUInt32BE(0x2112a442, 0);
    const ip = [...response.subarray(28, 32)].map((b, i) => b ^ cookie[i]).join(".");
    assert.equal(ip, "127.0.0.1");
  } finally {
    await server.close();
  }
});

test("werift: ICE + DTLS + SCTP data channel between two Node peers", async () => {
  const a = new RTCPeerConnection({ iceServers: [] });
  const b = new RTCPeerConnection({ iceServers: [] });
  try {
    a.onIceCandidate.subscribe((c) => c && b.addIceCandidate(c).catch(() => {}));
    b.onIceCandidate.subscribe((c) => c && a.addIceCandidate(c).catch(() => {}));

    const dc = await a.createDataChannel("proof");
    assert.ok(dc);

    const received = new Promise((resolve) => {
      b.onDataChannel.subscribe((channel) => {
        channel.onMessage.subscribe((msg) => resolve(String(msg)));
      });
    });
    const open = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("data channel did not open")), 15000);
      dc.stateChanged.subscribe((state) => {
        if (state === "open") {
          clearTimeout(timer);
          resolve(state);
        }
      });
    });

    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription);

    await open;
    dc.send("netplus-webrtc-poc");
    assert.equal(await received, "netplus-webrtc-poc");

    assert.equal(a.connectionState, "connected");
    assert.equal(b.connectionState, "connected");
    const dtlsStates = a.dtlsTransports.map((transport) => transport.state);
    assert.ok(dtlsStates.includes("connected"), `dtls states: ${JSON.stringify(dtlsStates)}`);
  } finally {
    a.close();
    b.close();
  }
});
