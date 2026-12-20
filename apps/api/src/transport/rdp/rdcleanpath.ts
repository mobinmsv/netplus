/**
 * Minimal DER codec for IronRDP's RDCleanPath handshake (VERSION_1 = 3390).
 *
 * RDCleanPathPdu is an ASN.1 SEQUENCE whose optional fields are explicitly
 * tagged [0]..[9]. We implement only the fields NetPlus relays; unknown fields
 * are rejected rather than guessed so a malformed handshake cannot desync the
 * TCP/TLS relay.
 */
export const RDCLEANPATH_VERSION_1 = 3390;
const MAX_PDU_BYTES = 64 * 1024;

export class RdcCleanPathCodecError extends Error {
  constructor(
    readonly code: "rdcleanpath_malformed" | "rdcleanpath_oversized",
    message: string,
  ) {
    super(message);
    this.name = "RdcCleanPathCodecError";
  }
}

export interface RdcCleanPathRequest {
  version: number;
  destination: string;
  proxyAuth: string;
  x224: Buffer;
  preconnectionBlob?: string;
}

export interface RdcCleanPathResponse {
  version: number;
  x224: Buffer;
  certChain: Buffer[];
  serverAddr: string;
}

export interface RdcCleanPathErrorDetails {
  errorCode: number;
  httpStatusCode?: number;
  wsaError?: number;
  tlsAlertCode?: number;
}

export interface RdcCleanPathErrorPdu {
  version: number;
  error: RdcCleanPathErrorDetails;
}

interface DerElement {
  tag: number;
  content: Buffer;
  next: number;
}

function fail(message: string): never {
  throw new RdcCleanPathCodecError("rdcleanpath_malformed", message);
}

function encodeLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining = Math.floor(remaining / 256);
  }
  if (bytes.length > 3) fail("DER length too large");
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeLength(content.length), content]);
}

function encodeIntegerContent(value: number): Buffer {
  if (!Number.isInteger(value) || value < 0 || !Number.isSafeInteger(value)) {
    fail("invalid DER integer");
  }
  if (value === 0) return Buffer.from([0]);
  const bytes: number[] = [];
  let remaining = value;
  while (remaining > 0) {
    bytes.unshift(remaining % 256);
    remaining = Math.floor(remaining / 256);
  }
  if (bytes[0]! & 0x80) bytes.unshift(0);
  return Buffer.from(bytes);
}

function integer(value: number): Buffer {
  return tlv(0x02, encodeIntegerContent(value));
}

function octetString(value: Buffer): Buffer {
  return tlv(0x04, value);
}

function utf8String(value: string): Buffer {
  return tlv(0x0c, Buffer.from(value, "utf8"));
}

function explicit(tagNumber: number, inner: Buffer): Buffer {
  return tlv(0xa0 | tagNumber, inner);
}

function sequence(content: Buffer): Buffer {
  return tlv(0x30, content);
}

function encodeErrorDetails(details: RdcCleanPathErrorDetails): Buffer {
  const fields: Buffer[] = [explicit(0, integer(details.errorCode))];
  if (details.httpStatusCode !== undefined) {
    fields.push(explicit(1, integer(details.httpStatusCode)));
  }
  if (details.wsaError !== undefined) {
    fields.push(explicit(2, integer(details.wsaError)));
  }
  if (details.tlsAlertCode !== undefined) {
    fields.push(explicit(3, integer(details.tlsAlertCode)));
  }
  return sequence(Buffer.concat(fields));
}

export function encodeRdcCleanPathRequest(input: {
  destination: string;
  proxyAuth: string;
  x224: Buffer;
  preconnectionBlob?: string;
}): Buffer {
  const fields: Buffer[] = [
    explicit(0, integer(RDCLEANPATH_VERSION_1)),
    explicit(2, utf8String(input.destination)),
    explicit(3, utf8String(input.proxyAuth)),
  ];
  if (input.preconnectionBlob !== undefined) {
    fields.push(explicit(5, utf8String(input.preconnectionBlob)));
  }
  fields.push(explicit(6, octetString(input.x224)));
  return sequence(Buffer.concat(fields));
}

export function encodeRdcCleanPathResponse(input: {
  x224: Buffer;
  certChain: Buffer[];
  serverAddr: string;
}): Buffer {
  const certs = sequence(Buffer.concat(input.certChain.map((cert) => octetString(cert))));
  return sequence(
    Buffer.concat([
      explicit(0, integer(RDCLEANPATH_VERSION_1)),
      explicit(6, octetString(input.x224)),
      explicit(7, certs),
      explicit(9, utf8String(input.serverAddr)),
    ]),
  );
}

export function encodeRdcCleanPathError(input: RdcCleanPathErrorDetails): Buffer {
  return sequence(
    Buffer.concat([
      explicit(0, integer(RDCLEANPATH_VERSION_1)),
      explicit(1, encodeErrorDetails(input)),
    ]),
  );
}

function readElement(buffer: Buffer, offset: number): DerElement {
  if (offset >= buffer.length) fail("truncated DER element");
  const tag = buffer[offset]!;
  const firstLength = buffer[offset + 1];
  if (firstLength === undefined) fail("truncated DER length");
  let contentStart = offset + 2;
  let length = firstLength;
  if (firstLength & 0x80) {
    const count = firstLength & 0x7f;
    if (count === 0 || count > 3) fail("invalid DER length");
    if (offset + 2 + count > buffer.length) fail("truncated DER length");
    length = 0;
    for (let index = 0; index < count; index++) {
      length = length * 256 + buffer[offset + 2 + index]!;
    }
    if (length < 0x80) fail("non-minimal DER length");
    contentStart = offset + 2 + count;
  }
  const end = contentStart + length;
  if (end > buffer.length) fail("truncated DER content");
  return { tag, content: buffer.subarray(contentStart, end), next: end };
}

function readSequence(buffer: Buffer): Buffer {
  if (buffer.length > MAX_PDU_BYTES) {
    throw new RdcCleanPathCodecError("rdcleanpath_oversized", "RDCleanPath PDU exceeds 64 KiB");
  }
  const element = readElement(buffer, 0);
  if (element.tag !== 0x30) fail("RDCleanPath PDU must be a SEQUENCE");
  if (element.next !== buffer.length) fail("trailing bytes after RDCleanPath PDU");
  return element.content;
}

function decodeInteger(content: Buffer): number {
  if (content.length === 0 || content.length > 8) fail("invalid DER integer");
  if (content[0]! & 0x80) fail("negative DER integer");
  if (content.length > 1 && content[0] === 0 && !(content[1]! & 0x80)) {
    fail("non-minimal DER integer");
  }
  let value = 0;
  for (const byte of content) {
    value = value * 256 + byte;
  }
  if (!Number.isSafeInteger(value)) fail("DER integer out of range");
  return value;
}

function decodeUtf8(content: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    fail("invalid UTF-8 string");
  }
}

function decodeExplicit(element: DerElement, tagNumber: number): DerElement {
  if (element.tag !== 0xa0 + tagNumber) fail(`expected context tag [${tagNumber}]`);
  const inner = readElement(element.content, 0);
  if (inner.next !== element.content.length) fail("extra bytes in explicit DER field");
  return inner;
}

interface TopField {
  tag: number;
  inner: DerElement;
}

function readTopFields(content: Buffer): Map<number, DerElement> {
  const fields = new Map<number, DerElement>();
  let offset = 0;
  let previous = -1;
  while (offset < content.length) {
    const element = readElement(content, offset);
    offset = element.next;
    if ((element.tag & 0xe0) !== 0xa0) fail("unexpected non-context field");
    const tagNumber = element.tag & 0x1f;
    if (tagNumber <= previous) fail("context fields out of order or duplicated");
    previous = tagNumber;
    const inner = decodeExplicit(element, tagNumber);
    fields.set(tagNumber, inner);
  }
  return fields;
}

function decodeStringField(fields: Map<number, DerElement>, tagNumber: number, required: true): string;
function decodeStringField(fields: Map<number, DerElement>, tagNumber: number, required: false): string | undefined;
function decodeStringField(fields: Map<number, DerElement>, tagNumber: number, required: boolean): string | undefined {
  const field = fields.get(tagNumber);
  if (!field) {
    if (required) fail(`missing required field [${tagNumber}]`);
    return undefined;
  }
  if (field.tag !== 0x0c) fail(`field [${tagNumber}] must be UTF8String`);
  return decodeUtf8(field.content);
}

function decodeOctetField(fields: Map<number, DerElement>, tagNumber: number): Buffer | undefined {
  const field = fields.get(tagNumber);
  if (!field) return undefined;
  if (field.tag !== 0x04) fail(`field [${tagNumber}] must be OCTET STRING`);
  return field.content;
}

function decodeVersion(fields: Map<number, DerElement>): number {
  const field = fields.get(0);
  if (!field || field.tag !== 0x02) fail("missing version [0]");
  const version = decodeInteger(field.content);
  if (version !== RDCLEANPATH_VERSION_1) fail("unsupported RDCleanPath version");
  return version;
}

function rejectUnexpected(fields: Map<number, DerElement>, allowed: number[]): void {
  for (const tag of fields.keys()) {
    if (!allowed.includes(tag)) fail(`unexpected field [${tag}]`);
  }
}

export function decodeRdcCleanPathRequest(buffer: Buffer): RdcCleanPathRequest {
  const fields = readTopFields(readSequence(buffer));
  rejectUnexpected(fields, [0, 2, 3, 5, 6]);
  const version = decodeVersion(fields);
  const destination = decodeStringField(fields, 2, true);
  const proxyAuth = decodeStringField(fields, 3, true);
  const preconnectionBlob = decodeStringField(fields, 5, false);
  const x224 = decodeOctetField(fields, 6);
  if (!x224 || x224.length === 0) fail("missing X.224 request [6]");
  return {
    version,
    destination,
    proxyAuth,
    x224,
    ...(preconnectionBlob !== undefined ? { preconnectionBlob } : {}),
  };
}

export function decodeRdcCleanPathResponse(buffer: Buffer): RdcCleanPathResponse {
  const fields = readTopFields(readSequence(buffer));
  rejectUnexpected(fields, [0, 6, 7, 9]);
  const version = decodeVersion(fields);
  const x224 = decodeOctetField(fields, 6);
  if (!x224 || x224.length === 0) fail("missing X.224 response [6]");
  const chainField = fields.get(7);
  if (!chainField || chainField.tag !== 0x30) fail("missing certificate chain [7]");
  const certChain: Buffer[] = [];
  let offset = 0;
  while (offset < chainField.content.length) {
    const element = readElement(chainField.content, offset);
    offset = element.next;
    if (element.tag !== 0x04) fail("certificate chain must contain OCTET STRING entries");
    certChain.push(element.content);
  }
  if (certChain.length === 0) fail("empty certificate chain");
  const serverAddr = decodeStringField(fields, 9, true);
  return { version, x224, certChain, serverAddr };
}

function decodeErrorDetails(element: DerElement): RdcCleanPathErrorDetails {
  if (element.tag !== 0x30) fail("error field must be a SEQUENCE");
  const fields = readTopFields(element.content);
  rejectUnexpected(fields, [0, 1, 2, 3]);
  const errorField = fields.get(0);
  if (!errorField || errorField.tag !== 0x02) fail("missing error_code [0]");
  const errorCode = decodeInteger(errorField.content);
  const optional = (tagNumber: number): number | undefined => {
    const field = fields.get(tagNumber);
    if (!field) return undefined;
    if (field.tag !== 0x02) fail(`error field [${tagNumber}] must be INTEGER`);
    return decodeInteger(field.content);
  };
  const httpStatusCode = optional(1);
  const wsaError = optional(2);
  const tlsAlertCode = optional(3);
  return {
    errorCode,
    ...(httpStatusCode !== undefined ? { httpStatusCode } : {}),
    ...(wsaError !== undefined ? { wsaError } : {}),
    ...(tlsAlertCode !== undefined ? { tlsAlertCode } : {}),
  };
}

export function decodeRdcCleanPathError(buffer: Buffer): RdcCleanPathErrorPdu {
  const fields = readTopFields(readSequence(buffer));
  rejectUnexpected(fields, [0, 1]);
  const version = decodeVersion(fields);
  const errorField = fields.get(1);
  if (!errorField) fail("missing error [1]");
  return { version, error: decodeErrorDetails(errorField) };
}
