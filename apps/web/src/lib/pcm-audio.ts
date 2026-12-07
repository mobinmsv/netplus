/**
 * Browser PCM playback and microphone chunking.
 *
 * Audio output uses an AudioWorklet ring so jitter does not turn into a stalled
 * element. The microphone path captures the *client* microphone for the
 * browser-to-host monitor; it is not a remote application microphone.
 */

const PLAYER_WORKLET = `
class NetPlusPcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunks = [];
    this.offset = 0;
    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data) return;
      if (data.stop) { this.chunks = []; this.offset = 0; return; }
      if (data.data instanceof Float32Array) this.chunks.push(data);
    };
  }
  process(inputs, outputs) {
    const out = outputs[0];
    for (const channel of out) channel.fill(0);
    let written = 0;
    const frames = out[0].length;
    while (written < frames && this.chunks.length > 0) {
      const chunk = this.chunks[0];
      const channels = Math.max(1, chunk.channels || 1);
      const total = Math.floor(chunk.data.length / channels);
      const available = total - this.offset;
      if (available <= 0) { this.chunks.shift(); this.offset = 0; continue; }
      const take = Math.min(frames - written, available);
      for (let i = 0; i < take; i++) {
        for (let channel = 0; channel < out.length; channel++) {
          const source = Math.min(channel, channels - 1);
          out[channel][written + i] = chunk.data[(this.offset + i) * channels + source];
        }
      }
      this.offset += take;
      written += take;
      if (this.offset >= total) { this.chunks.shift(); this.offset = 0; }
    }
    return true;
  }
}
registerProcessor('netplus-pcm-player', NetPlusPcmPlayer);
`;

const MIC_WORKLET = `
class NetPlusMicChunker extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(4800);
    this.fill = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const data = input[0];
    for (let i = 0; i < data.length; i++) {
      this.buffer[this.fill++] = data[i];
      if (this.fill === this.buffer.length) {
        this.port.postMessage(this.buffer.slice(0));
        this.fill = 0;
      }
    }
    return true;
  }
}
registerProcessor('netplus-mic-chunker', NetPlusMicChunker);
`;

function moduleUrl(code: string): string {
  return URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
}

function resample(input: Float32Array, channels: number, inputRate: number, outputRate: number): Float32Array {
  if (inputRate === outputRate || inputRate <= 0) return input;
  const inFrames = Math.floor(input.length / channels);
  const outFrames = Math.max(1, Math.floor(inFrames * (outputRate / inputRate)));
  const out = new Float32Array(outFrames * channels);
  for (let frame = 0; frame < outFrames; frame++) {
    const source = (frame * inputRate) / outputRate;
    const base = Math.floor(source);
    const next = Math.min(inFrames - 1, base + 1);
    const fraction = source - base;
    for (let channel = 0; channel < channels; channel++) {
      const a = input[base * channels + channel] ?? 0;
      const b = input[next * channels + channel] ?? a;
      out[frame * channels + channel] = a + (b - a) * fraction;
    }
  }
  return out;
}

export class PcmPlayer {
  private constructor(
    private readonly context: AudioContext,
    private readonly node: AudioWorkletNode,
    private readonly gain: GainNode,
  ) {}

  static async create(sampleRate = 48_000): Promise<PcmPlayer> {
    const context = new AudioContext({ sampleRate, latencyHint: "interactive" });
    const url = moduleUrl(PLAYER_WORKLET);
    try {
      await context.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const node = new AudioWorkletNode(context, "netplus-pcm-player");
    const gain = context.createGain();
    node.connect(gain).connect(context.destination);
    await context.resume();
    return new PcmPlayer(context, node, gain);
  }

  push(payload: Uint8Array, sampleRate: number, channels: number, encoding: "f32" | "pcm16"): void {
    let samples: Float32Array;
    if (encoding === "f32") {
      const copy = payload.byteOffset === 0 && payload.byteLength === payload.buffer.byteLength
        ? payload.buffer
        : payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength);
      samples = new Float32Array(copy);
    } else {
      const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const count = Math.floor(payload.byteLength / 2);
      samples = new Float32Array(count);
      for (let i = 0; i < count; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
    }
    if (channels < 1 || channels > 2) return;
    const adjusted = resample(samples, channels, sampleRate, this.context.sampleRate);
    // Copy through postMessage so the worklet owns a stable buffer.
    this.node.port.postMessage({ data: adjusted, channels });
  }

  setMuted(muted: boolean): void {
    this.gain.gain.value = muted ? 0 : 1;
  }

  async close(): Promise<void> {
    try {
      this.node.port.postMessage({ stop: true });
    } catch {
      /* already closed */
    }
    this.node.disconnect();
    this.gain.disconnect();
    await this.context.close().catch(() => undefined);
  }
}

export interface MicCapture {
  stop(): void;
}

export async function startMicCapture(onFrame: (pcm16: ArrayBuffer) => void): Promise<MicCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      sampleRate: 48_000,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  const context = new AudioContext({ sampleRate: 48_000, latencyHint: "interactive" });
  const url = moduleUrl(MIC_WORKLET);
  try {
    await context.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const source = context.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(context, "netplus-mic-chunker");
  const silent = context.createGain();
  silent.gain.value = 0;
  source.connect(node).connect(silent).connect(context.destination);
  node.port.onmessage = (event) => {
    const floats = event.data as Float32Array;
    const pcm = new Int16Array(floats.length);
    for (let i = 0; i < floats.length; i++) {
      const value = Math.max(-1, Math.min(1, floats[i] ?? 0));
      pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
    }
    onFrame(pcm.buffer);
  };
  await context.resume();
  return {
    stop(): void {
      stream.getTracks().forEach((track) => track.stop());
      node.port.onmessage = null;
      source.disconnect();
      node.disconnect();
      silent.disconnect();
      void context.close().catch(() => undefined);
    },
  };
}
