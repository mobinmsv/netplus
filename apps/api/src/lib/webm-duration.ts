/**
 * Minimal EBML/WebM duration patcher for MediaRecorder recordings.
 *
 * MediaRecorder writes an unknown-sized Segment and no Segment/Info Duration.
 * Browsers then treat the file as live/unseekable. This helper locates the
 * Segment Info element and inserts (or replaces) the float64 Duration element
 * in TimecodeScale units without touching cluster payloads. It refuses input
 * that has a SeekHead before Info, because inserting bytes would invalidate
 * its absolute positions.
 */

const EBML_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const SEEK_HEAD_ID = 0x114d9b74;
const INFO_ID = 0x1549a966;
const TIMECODE_SCALE_ID = 0x2ad7b1;
const DURATION_ID = 0x4489;

interface ElementHeader {
  id: number;
  start: number;
  sizeStart: number;
  dataStart: number;
  dataEnd: number;
  next: number;
}

function readElementId(bytes: Uint8Array, pos: number): { id: number; length: number } {
  if (pos >= bytes.length) throw new Error("EBML_TRUNCATED");
  const first = bytes[pos]!;
  if (first === 0) throw new Error("EBML_INVALID_ID");
  let length = 1;
  let mask = 0x80;
  while ((first & mask) === 0) {
    length++;
    mask >>= 1;
    if (length > 4) throw new Error("EBML_INVALID_ID");
  }
  if (pos + length > bytes.length) throw new Error("EBML_TRUNCATED");
  let id = 0;
  for (let i = 0; i < length; i++) id = id * 256 + bytes[pos + i]!;
  return { id, length };
}

function readSize(bytes: Uint8Array, pos: number): { value: number | null; length: number } {
  if (pos >= bytes.length) throw new Error("EBML_TRUNCATED");
  const first = bytes[pos]!;
  if (first === 0) throw new Error("EBML_INVALID_SIZE");
  let length = 1;
  let mask = 0x80;
  while ((first & mask) === 0) {
    length++;
    mask >>= 1;
    if (length > 8) throw new Error("EBML_INVALID_SIZE");
  }
  if (pos + length > bytes.length) throw new Error("EBML_TRUNCATED");
  const valueBits = first & (mask - 1);
  let value = BigInt(valueBits);
  let unknown = valueBits === mask - 1;
  for (let i = 1; i < length; i++) {
    const byte = bytes[pos + i]!;
    if (byte !== 0xff) unknown = false;
    value = (value << 8n) | BigInt(byte);
  }
  if (unknown) return { value: null, length };
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("EBML_SIZE_TOO_LARGE");
  return { value: Number(value), length };
}

function encodeSize(value: number, minimumLength = 1): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("EBML_INVALID_SIZE");
  let length = minimumLength;
  while (length <= 8) {
    const max = 2 ** (7 * length) - 2;
    if (value <= max) break;
    length++;
  }
  if (length > 8) throw new Error("EBML_INVALID_SIZE");
  const out = new Uint8Array(length);
  let remaining = BigInt(value);
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  out[0]! |= 0x80 >> (length - 1);
  return out;
}

function readElementHeader(bytes: Uint8Array, pos: number, limit: number): ElementHeader {
  const id = readElementId(bytes, pos);
  const size = readSize(bytes, pos + id.length);
  const sizeStart = pos + id.length;
  const dataStart = sizeStart + size.length;
  if (size.value === null) {
    return { id: id.id, start: pos, sizeStart, dataStart, dataEnd: limit, next: limit };
  }
  const dataEnd = dataStart + size.value;
  if (dataEnd > limit || dataEnd < dataStart) throw new Error("EBML_TRUNCATED");
  return { id: id.id, start: pos, sizeStart, dataStart, dataEnd, next: dataEnd };
}

function findSegmentAndInfo(bytes: Uint8Array): {
  info: ElementHeader;
  timecodeScale: number;
  duration: ElementHeader | null;
  segment: ElementHeader;
} {
  const header = readElementHeader(bytes, 0, bytes.length);
  if (header.id !== EBML_ID) throw new Error("WEBM_EBML_HEADER_MISSING");
  const segment = readElementHeader(bytes, header.next, bytes.length);
  if (segment.id !== SEGMENT_ID) throw new Error("WEBM_SEGMENT_MISSING");
  const segmentLimit = segment.dataEnd;
  let pos = segment.dataStart;
  while (pos < segmentLimit) {
    const child = readElementHeader(bytes, pos, segmentLimit);
    if (child.id === INFO_ID) {
      let timecodeScale = 1_000_000;
      let duration: ElementHeader | null = null;
      let infoPos = child.dataStart;
      while (infoPos < child.dataEnd) {
        const field = readElementHeader(bytes, infoPos, child.dataEnd);
        if (field.id === TIMECODE_SCALE_ID) {
          const length = field.dataEnd - field.dataStart;
          if (length < 1 || length > 8) throw new Error("WEBM_TIMECODE_SCALE_INVALID");
          let scale = 0;
          for (let i = field.dataStart; i < field.dataEnd; i++) scale = scale * 256 + bytes[i]!;
          if (scale > 0) timecodeScale = scale;
        } else if (field.id === DURATION_ID) {
          duration = field;
        }
        infoPos = field.next;
      }
      return { info: child, timecodeScale, duration, segment };
    }
    if (child.id === SEEK_HEAD_ID) throw new Error("WEBM_SEEKHEAD_UNSUPPORTED");
    pos = child.next;
  }
  throw new Error("WEBM_INFO_MISSING");
}

function parseDuration(bytes: Uint8Array, field: ElementHeader, timecodeScale: number): number {
  const length = field.dataEnd - field.dataStart;
  if (length !== 4 && length !== 8) throw new Error("WEBM_DURATION_INVALID");
  const view = new DataView(bytes.buffer, bytes.byteOffset + field.dataStart, length);
  const units = length === 8 ? view.getFloat64(0, false) : view.getFloat32(0, false);
  if (!Number.isFinite(units) || units < 0) throw new Error("WEBM_DURATION_INVALID");
  return (units * timecodeScale) / 1_000_000;
}

export function readWebmDurationMs(bytes: Uint8Array): number | null {
  if (!(bytes instanceof Uint8Array)) throw new Error("WEBM_INVALID_INPUT");
  const { info, timecodeScale, duration } = findSegmentAndInfo(bytes);
  if (!duration || duration.dataEnd <= info.dataStart) return null;
  return parseDuration(bytes, duration, timecodeScale);
}

export function patchWebmDuration(bytes: Uint8Array, durationMs: number): Uint8Array {
  if (!(bytes instanceof Uint8Array)) throw new Error("WEBM_INVALID_INPUT");
  if (!Number.isFinite(durationMs) || durationMs <= 0) throw new Error("WEBM_DURATION_INVALID");
  const { info, timecodeScale, duration, segment } = findSegmentAndInfo(bytes);
  const units = (durationMs * 1_000_000) / timecodeScale;
  const durationElement = new Uint8Array(11);
  durationElement[0] = 0x44;
  durationElement[1] = 0x89;
  durationElement[2] = 0x88;
  new DataView(durationElement.buffer).setFloat64(3, units, false);

  const oldInfoData = bytes.subarray(info.dataStart, info.dataEnd);
  let newInfoData: Uint8Array;
  if (duration) {
    const before = bytes.subarray(info.dataStart, duration.start);
    const after = bytes.subarray(duration.next, info.dataEnd);
    newInfoData = new Uint8Array(before.length + durationElement.length + after.length);
    newInfoData.set(before, 0);
    newInfoData.set(durationElement, before.length);
    newInfoData.set(after, before.length + durationElement.length);
  } else {
    const durationStale = durationElement.length;
    newInfoData = new Uint8Array(oldInfoData.length + durationStale);
    newInfoData.set(oldInfoData, 0);
    newInfoData.set(durationElement, oldInfoData.length);
  }

  const sizeBytes = encodeSize(newInfoData.length, 1);
  const infoIdBytes = bytes.subarray(info.start, info.sizeStart);
  const newInfo = new Uint8Array(infoIdBytes.length + sizeBytes.length + newInfoData.length);
  newInfo.set(infoIdBytes, 0);
  newInfo.set(sizeBytes, infoIdBytes.length);
  newInfo.set(newInfoData, infoIdBytes.length + sizeBytes.length);

  const delta = newInfo.length - (info.dataEnd - info.start);
  const out = new Uint8Array(bytes.length + delta);
  out.set(bytes.subarray(0, info.start), 0);
  out.set(newInfo, info.start);
  out.set(bytes.subarray(info.dataEnd), info.start + newInfo.length);

  // Keep a known Segment size consistent; unknown-size MediaRecorder segments
  // keep their all-ones size marker.
  if (segmentSizeKnown(bytes, segment)) {
    const oldSegmentSize = segment.dataEnd - segment.dataStart;
    const newSegmentSize = oldSegmentSize + delta;
    const segmentSizeLength = segment.dataStart - segment.sizeStart;
    const encoded = encodeSize(newSegmentSize, segmentSizeLength);
    if (encoded.length !== segmentSizeLength) throw new Error("WEBM_SEGMENT_SIZE_OVERFLOW");
    out.set(encoded, segment.sizeStart);
  }
  return out;
}

function segmentSizeKnown(bytes: Uint8Array, segment: ElementHeader): boolean {
  // Unknown-size VINTs have every VINT_DATA bit set to 1.
  const length = segment.dataStart - segment.sizeStart;
  const first = bytes[segment.sizeStart]!;
  const marker = 0x80 >> (length - 1);
  const valueMask = marker - 1;
  if ((first & valueMask) !== valueMask) return true;
  for (let i = 1; i < length; i++) {
    if (bytes[segment.sizeStart + i] !== 0xff) return true;
  }
  return false;
}
