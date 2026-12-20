import { describe, expect, it } from "vitest";
import {
  RDCLEANPATH_VERSION_1,
  decodeRdcCleanPathError,
  decodeRdcCleanPathRequest,
  decodeRdcCleanPathResponse,
  encodeRdcCleanPathError,
  encodeRdcCleanPathRequest,
  encodeRdcCleanPathResponse,
  RdcCleanPathCodecError,
} from "../../apps/api/src/transport/rdp/rdcleanpath.js";

const X224_REQUEST = Buffer.from("030000130ee000000000000100080003000000", "hex");
const X224_RESPONSE = Buffer.from("030000130e d00000000100208000003000000".replace(/\s+/g, ""), "hex");
const CERT_LEAF = Buffer.from([0x30, 0x82, 0x01, 0x02, 0xde, 0xad, 0xbe, 0xef]);
const CERT_ISSUER = Buffer.from([0x30, 0x82, 0x00, 0x10, 0xca, 0xfe]);

describe("RDCleanPath DER codec", () => {
  it("round-trips a version-1 request with optional preconnection blob", () => {
    const encoded = encodeRdcCleanPathRequest({
      destination: "127.0.0.2:3389",
      proxyAuth: "np6.ticket.sig",
      x224: X224_REQUEST,
      preconnectionBlob: "pcb-value",
    });
    expect(encoded[0]).toBe(0x30);
    const decoded = decodeRdcCleanPathRequest(encoded);
    expect(decoded).toEqual({
      version: RDCLEANPATH_VERSION_1,
      destination: "127.0.0.2:3389",
      proxyAuth: "np6.ticket.sig",
      x224: X224_REQUEST,
      preconnectionBlob: "pcb-value",
    });
  });

  it("omits the optional preconnection blob when absent", () => {
    const encoded = encodeRdcCleanPathRequest({
      destination: "127.0.0.2:3389",
      proxyAuth: "ticket",
      x224: X224_REQUEST,
    });
    expect(decodeRdcCleanPathRequest(encoded).preconnectionBlob).toBeUndefined();
  });

  it("encodes and decodes a response with X.224, server address and cert chain", () => {
    const encoded = encodeRdcCleanPathResponse({
      x224: X224_RESPONSE,
      certChain: [CERT_LEAF, CERT_ISSUER],
      serverAddr: "127.0.0.2",
    });
    const decoded = decodeRdcCleanPathResponse(encoded);
    expect(decoded).toEqual({
      version: RDCLEANPATH_VERSION_1,
      x224: X224_RESPONSE,
      certChain: [CERT_LEAF, CERT_ISSUER],
      serverAddr: "127.0.0.2",
    });
  });

  it("encodes and decodes errors with optional detail fields", () => {
    const encoded = encodeRdcCleanPathError({
      errorCode: 105,
      httpStatusCode: 502,
      wsaError: 10061,
      tlsAlertCode: 40,
    });
    expect(decodeRdcCleanPathError(encoded)).toEqual({
      version: RDCLEANPATH_VERSION_1,
      error: { errorCode: 105, httpStatusCode: 502, wsaError: 10061, tlsAlertCode: 40 },
    });
  });

  it("rejects malformed, truncated, trailing, wrong-version and oversized requests", () => {
    const valid = encodeRdcCleanPathRequest({
      destination: "127.0.0.2:3389",
      proxyAuth: "ticket",
      x224: X224_REQUEST,
    });
    expect(() => decodeRdcCleanPathRequest(Buffer.from("not-der"))).toThrow(RdcCleanPathCodecError);
    expect(() => decodeRdcCleanPathRequest(valid.subarray(0, valid.length - 1))).toThrow(RdcCleanPathCodecError);
    expect(() => decodeRdcCleanPathRequest(Buffer.concat([valid, Buffer.from([0])]))).toThrow(RdcCleanPathCodecError);
    expect(() => decodeRdcCleanPathRequest(Buffer.alloc(70_000, 0x30))).toThrow(RdcCleanPathCodecError);
    // version [0] = 3389 (BASE_VERSION) instead of VERSION_1 (3390)
    const wrongVersion = Buffer.from(valid);
    const marker = Buffer.from([0xa0, 0x04, 0x02, 0x02, 0x0d, 0x3e]);
    const at = wrongVersion.indexOf(marker);
    expect(at).toBeGreaterThanOrEqual(0);
    wrongVersion[at + 5] = 0x3d;
    expect(() => decodeRdcCleanPathRequest(wrongVersion)).toThrow(RdcCleanPathCodecError);
  });

  it("rejects missing required fields", () => {
    const minimal = encodeRdcCleanPathError({ errorCode: 1 });
    expect(() => decodeRdcCleanPathRequest(minimal)).toThrow(RdcCleanPathCodecError);
  });
});
