#!/usr/bin/env node
/**
 * Writes a 2-second 440 Hz mono tone used by Chrome's
 * --use-file-for-fake-audio-capture in scripts/bench/audio-devices.mjs.
 * The tone makes the browser microphone path verifiably non-silent.
 */
import { writeFileSync } from "node:fs";

const sampleRate = 48_000;
const seconds = 2;
const frequency = 440;
const amplitude = 0.25;
const frames = sampleRate * seconds;
const dataBytes = frames * 2;
const buffer = Buffer.alloc(44 + dataBytes);

buffer.write("RIFF", 0, "ascii");
buffer.writeUInt32LE(36 + dataBytes, 4);
buffer.write("WAVE", 8, "ascii");
buffer.write("fmt ", 12, "ascii");
buffer.writeUInt32LE(16, 16);
buffer.writeUInt16LE(1, 20); // PCM
buffer.writeUInt16LE(1, 22); // mono
buffer.writeUInt32LE(sampleRate, 24);
buffer.writeUInt32LE(sampleRate * 2, 28);
buffer.writeUInt16LE(2, 32);
buffer.writeUInt16LE(16, 34);
buffer.write("data", 36, "ascii");
buffer.writeUInt32LE(dataBytes, 40);

for (let frame = 0; frame < frames; frame++) {
  const value = Math.sin((2 * Math.PI * frequency * frame) / sampleRate) * amplitude;
  buffer.writeInt16LE(Math.round(value * 32767), 44 + frame * 2);
}

const output = process.argv[2] ?? ".data/phase7-demo/audio-tone.wav";
writeFileSync(output, buffer);
console.log(`OK ${output} (${buffer.length} bytes)`);
