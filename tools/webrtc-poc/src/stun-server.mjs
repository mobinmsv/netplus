/**
 * Minimal RFC 5389 STUN binding server for the POC.
 *
 * Purpose: prove that ICE/STUN actually runs, locally and offline, instead of
 * pointing at a public STUN server we cannot rely on in CI or on a locked-down
 * network. It answers Binding Requests with XOR-MAPPED-ADDRESS, which is all a
 * browser needs for server-reflexive candidate gathering.
 *
 * It is a lab tool. It does not implement MESSAGE-INTEGRITY, TURN or any
 * authentication, and must never be exposed to an untrusted network.
 */
import dgram from "node:dgram";

const MAGIC_COOKIE = 0x2112a442;
const BINDING_REQUEST = 0x0001;
const BINDING_SUCCESS = 0x0101;
const ATTR_XOR_MAPPED_ADDRESS = 0x0020;

export function createStunServer({ port = 3478, host = "127.0.0.1" } = {}) {
  const socket = dgram.createSocket("udp4");
  const stats = { requests: 0, responses: 0, malformed: 0, firstRequestAt: null, lastRequestAt: null };

  socket.on("message", (msg, rinfo) => {
    if (msg.length < 20 || msg.readUInt32BE(4) !== MAGIC_COOKIE) {
      stats.malformed++;
      return;
    }
    const type = msg.readUInt16BE(0);
    if (type !== BINDING_REQUEST) {
      stats.malformed++;
      return;
    }

    stats.requests++;
    const now = Date.now();
    stats.firstRequestAt ??= now;
    stats.lastRequestAt = now;

    const attrs = Buffer.alloc(12);
    attrs.writeUInt16BE(ATTR_XOR_MAPPED_ADDRESS, 0);
    attrs.writeUInt16BE(8, 2); // attribute length
    attrs.writeUInt8(0, 4); // reserved
    attrs.writeUInt8(0x01, 5); // IPv4
    attrs.writeUInt16BE(rinfo.port ^ (MAGIC_COOKIE >>> 16), 6);

    const cookie = Buffer.alloc(4);
    cookie.writeUInt32BE(MAGIC_COOKIE, 0);
    const ip = rinfo.address.split(".").map(Number);
    for (let i = 0; i < 4; i++) attrs.writeUInt8(ip[i] ^ cookie[i], 8 + i);

    const header = Buffer.alloc(20);
    header.writeUInt16BE(BINDING_SUCCESS, 0);
    header.writeUInt16BE(attrs.length, 2);
    cookie.copy(header, 4);
    msg.copy(header, 8, 8, 20); // transaction id

    socket.send(Buffer.concat([header, attrs]), rinfo.port, rinfo.address);
    stats.responses++;
  });

  return {
    stats,
    start: () =>
      new Promise((resolve, reject) => {
        socket.once("error", reject);
        socket.bind(port, host, () => {
          socket.off("error", reject);
          socket.unref?.();
          resolve(socket.address());
        });
      }),
    close: () => new Promise((resolve) => socket.close(resolve)),
  };
}
