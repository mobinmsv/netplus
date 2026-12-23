/**
 * Browser-side helpers for RDP media extensions:
 * - RDPSND audio output (PCM16 wave messages from IronRDP) via Web Audio.
 * - Base64 framing for microphone chunks sent over the session side-channel.
 */

export function bytesToBase64(bytes: Uint8Array | ArrayBuffer): string {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let offset = 0; offset < data.length; offset += 0x8000) {
    binary += String.fromCharCode(...data.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

interface WaveMessage {
  type: "wave";
  sampleRate: number;
  channels: number;
  data: Uint8Array | ArrayBuffer | ArrayLike<number>;
}

function asBytes(value: WaveMessage["data"]): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return Uint8Array.from(value);
}

export class RdpPcmAudioPlayer {
  private context: AudioContext | null = null;
  private gain: GainNode | null = null;
  private nextTime = 0;
  private closed = false;

  async resume(): Promise<boolean> {
    if (this.closed) return false;
    if (!this.context) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return false;
      try {
        this.context = new Ctor();
        this.gain = this.context.createGain();
        this.gain.gain.value = 0.85;
        this.gain.connect(this.context.destination);
      } catch {
        this.context = null;
        this.gain = null;
        return false;
      }
    }
    if (this.context.state === "suspended") {
      try {
        await this.context.resume();
      } catch {
        return false;
      }
    }
    return this.context.state === "running";
  }

  handle(message: unknown): void {
    if (this.closed || !message || typeof message !== "object") return;
    const record = message as { type?: unknown; sampleRate?: unknown; channels?: unknown; data?: unknown; left?: unknown; right?: unknown };
    if (record.type === "volume") {
      const left = typeof record.left === "number" ? record.left : 1;
      const right = typeof record.right === "number" ? record.right : left;
      const level = Math.max(0, Math.min(1, (left + right) / 2));
      if (this.gain) this.gain.gain.value = Math.max(0, Math.min(1, level * level * 0.85));
      return;
    }
    if (record.type === "close") {
      this.nextTime = 0;
      return;
    }
    if (record.type !== "wave") return;
    const sampleRate = typeof record.sampleRate === "number" && record.sampleRate > 0 ? record.sampleRate : 48_000;
    const channels = record.channels === 1 ? 1 : 2;
    if (!record.data) return;
    void this.play(asBytes(record.data as WaveMessage["data"]), sampleRate, channels);
  }

  private async play(bytes: Uint8Array, sampleRate: number, channels: number): Promise<void> {
    if (!(await this.resume()) || !this.context || !this.gain) return;
    const frames = Math.floor(bytes.length / (2 * channels));
    if (frames <= 0) return;
    const buffer = this.context.createBuffer(channels, frames, sampleRate);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let channel = 0; channel < channels; channel++) {
      const target = buffer.getChannelData(channel);
      for (let frame = 0; frame < frames; frame++) {
        target[frame] = view.getInt16((frame * channels + channel) * 2, true) / 32768;
      }
    }
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain);
    const now = this.context.currentTime;
    // Keep a small 20 ms cushion; if the stream fell behind or ran far ahead,
    // resynchronize instead of accumulating audible latency.
    if (this.nextTime < now + 0.015 || this.nextTime > now + 1.5) this.nextTime = now + 0.02;
    source.start(this.nextTime);
    this.nextTime += buffer.duration;
  }

  close(): void {
    this.closed = true;
    this.gain?.disconnect();
    this.gain = null;
    const context = this.context;
    this.context = null;
    if (context) void context.close().catch(() => undefined);
  }
}
