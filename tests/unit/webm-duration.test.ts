import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { patchWebmDuration, readWebmDurationMs } from "../../apps/api/src/lib/webm-duration.js";

const FIXTURE = new Uint8Array(readFileSync(new URL("../fixtures/media/recorder-no-duration.webm", import.meta.url)));

describe("WebM EBML duration", () => {
  it("reads missing duration from a MediaRecorder fixture", () => {
    expect(readWebmDurationMs(FIXTURE)).toBeNull();
  });

  it("inserts a finite duration without touching the media clusters", () => {
    const patched = patchWebmDuration(FIXTURE, 2_500);
    expect(patched.length).toBe(FIXTURE.length + 11);
    expect(readWebmDurationMs(patched)).toBeCloseTo(2_500, 3);
    expect(Array.from(patched.subarray(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(Array.from(patched.subarray(-64))).toEqual(Array.from(FIXTURE.subarray(-64)));
    expect(patched.length).toBeGreaterThan(FIXTURE.length);
  });

  it("replaces an existing duration idempotently and preserves TimecodeScale", () => {
    const first = patchWebmDuration(FIXTURE, 2_500);
    const second = patchWebmDuration(first, 1_250);
    expect(second.length).toBe(first.length);
    expect(readWebmDurationMs(second)).toBeCloseTo(1_250, 3);
    const third = patchWebmDuration(second, 1_250);
    expect(Array.from(third)).toEqual(Array.from(second));
  });

  it("handles a non-default TimecodeScale", () => {
    const scaled = new Uint8Array(FIXTURE);
    // TimecodeScale is 1_000_000 in the fixture bytes 0x32..0x37 (2A D7 B1 83 0F 42 40).
    const scaleAt = Buffer.from(scaled).indexOf(Buffer.from([0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]));
    expect(scaleAt).toBeGreaterThan(0);
    scaled.set([0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40], scaleAt);
    const patched = patchWebmDuration(scaled, 1_000);
    expect(readWebmDurationMs(patched)).toBeCloseTo(1_000, 1);
  });

  it("rejects invalid or truncated input", () => {
    expect(() => patchWebmDuration(new Uint8Array([1, 2, 3]), 1_000)).toThrow();
    expect(() => patchWebmDuration(FIXTURE, 0)).toThrow();
    expect(() => patchWebmDuration(FIXTURE, Number.NaN)).toThrow();
  });
});
