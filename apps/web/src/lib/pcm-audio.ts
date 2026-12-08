/**
 * Browser PCM playback and microphone chunking.
 *
 * Audio output uses an AudioWorklet ring so jitter does not turn into a stalled
 * element. The microphone path captures the *client* microphone for the
 * browser-to-host monitor; it is not a remote application microphone.
 */

export type AudioDeviceKind = "audioinput" | "audiooutput";

export interface AudioDeviceInfo {
  deviceId: string;
  kind: AudioDeviceKind;
  label: string;
  isDefault: boolean;
  hasLabel: boolean;
}

export interface AudioDeviceInventory {
  inputs: AudioDeviceInfo[];
  outputs: AudioDeviceInfo[];
}

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

function persianNumber(value: number): string {
  return String(value).replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)]!);
}

/**
 * Normalizes `enumerateDevices()` output. Before microphone permission is
 * granted Chrome returns entries with empty labels; those get stable fallback
 * labels instead of being dropped, so the user can still pick a device.
 */
export function normalizeAudioDevices(devices: unknown): AudioDeviceInventory {
  const inputs: AudioDeviceInfo[] = [];
  const outputs: AudioDeviceInfo[] = [];
  if (!Array.isArray(devices)) return { inputs, outputs };
  const seen = new Set<string>();
  for (const entry of devices) {
    if (!entry || typeof entry !== "object") continue;
    const device = entry as { deviceId?: unknown; kind?: unknown; label?: unknown };
    if (device.kind !== "audioinput" && device.kind !== "audiooutput") continue;
    if (typeof device.deviceId !== "string" || device.deviceId.length === 0) continue;
    const key = `${device.kind}:${device.deviceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rawLabel = typeof device.label === "string" ? device.label.trim() : "";
    const list = device.kind === "audioinput" ? inputs : outputs;
    const fallback = device.kind === "audioinput"
      ? `میکروفون ${persianNumber(list.length + 1)}`
      : `بلندگو ${persianNumber(list.length + 1)}`;
    const defaultLabel = device.kind === "audioinput" ? "میکروفون پیش‌فرض" : "بلندگوی پیش‌فرض";
    list.push({
      deviceId: device.deviceId,
      kind: device.kind,
      label: rawLabel || (device.deviceId === "default" ? defaultLabel : fallback),
      isDefault: device.deviceId === "default",
      hasLabel: rawLabel.length > 0,
    });
  }
  const defaultFirst = (list: AudioDeviceInfo[]) =>
    list.sort((left, right) => Number(right.isDefault) - Number(left.isDefault));
  defaultFirst(inputs);
  defaultFirst(outputs);
  return { inputs, outputs };
}

function secureContextError(): Error {
  const error = new Error("Microphone and device enumeration require HTTPS");
  error.name = "SecureContextError";
  return error;
}

export async function listAudioDevices(): Promise<AudioDeviceInventory> {
  if (!navigator.mediaDevices?.enumerateDevices) throw secureContextError();
  return normalizeAudioDevices(await navigator.mediaDevices.enumerateDevices());
}

export function audioDeviceErrorCode(error: unknown): string {
  const name = error && typeof error === "object" && "name" in error
    ? String((error as { name: unknown }).name)
    : "";
  switch (name) {
    case "SecureContextError":
      return "SECURE_CONTEXT_REQUIRED";
    case "NotAllowedError":
    case "SecurityError":
      return "PERMISSION_DENIED";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "DEVICE_NOT_FOUND";
    case "NotReadableError":
    case "TrackStartError":
      return "DEVICE_BUSY";
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "DEVICE_UNAVAILABLE";
    default:
      return "DEVICE_FAILED";
  }
}

/**
 * AudioContext.setSinkId uses the empty string to mean "system default", not
 * the enumerateDevices sentinel "default". Selecting "default" after another
 * speaker must explicitly reset the sink.
 */
export function sinkIdTarget(deviceId: string): string {
  return !deviceId || deviceId === "default" ? "" : deviceId;
}

// Served from /public so the worklet module is same-origin and allowed by the
// strict script-src CSP. A blob: worklet URL is blocked by that policy.
const WORKLET_URL = "/audio-worklets.js?v=1";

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

type PushSamples = (samples: Float32Array, channels: number) => void;

function floatToPcm16(floats: Float32Array): ArrayBuffer {
  const pcm = new Int16Array(floats.length);
  for (let i = 0; i < floats.length; i++) {
    const value = Math.max(-1, Math.min(1, floats[i] ?? 0));
    pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return pcm.buffer;
}

export class PcmPlayer {
  private constructor(
    private readonly context: AudioContext,
    private readonly node: AudioNode,
    private readonly gain: GainNode,
    private readonly enqueue: PushSamples,
    private readonly stopNode: () => void,
  ) {}

  static async create(sampleRate = 48_000): Promise<PcmPlayer> {
    const context = new AudioContext({ sampleRate, latencyHint: "interactive" });
    const gain = context.createGain();
    if (context.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      try {
        await context.audioWorklet.addModule(WORKLET_URL);
        const node = new AudioWorkletNode(context, "netplus-pcm-player");
        node.connect(gain).connect(context.destination);
        await context.resume();
        return new PcmPlayer(
          context,
          node,
          gain,
          (samples, channels) => node.port.postMessage({ data: samples, channels }),
          () => node.port.postMessage({ stop: true }),
        );
      } catch {
        /* fall through to ScriptProcessor if the worklet cannot load */
      }
    }
    // AudioWorklet is secure-context-only in Chromium; plain-HTTP LAN portals
    // still need audio, so fall back to the deprecated ScriptProcessorNode.
    const processor = context.createScriptProcessor(2048, 0, 2);
    const chunks: { data: Float32Array; channels: number; offset: number }[] = [];
    processor.onaudioprocess = (event) => {
      const out = event.outputBuffer;
      const frames = out.length;
      for (let channel = 0; channel < out.numberOfChannels; channel++) {
        out.getChannelData(channel).fill(0);
      }
      let written = 0;
      while (written < frames && chunks.length > 0) {
        const chunk = chunks[0]!;
        const total = Math.floor(chunk.data.length / chunk.channels);
        const available = total - chunk.offset;
        if (available <= 0) {
          chunks.shift();
          continue;
        }
        const take = Math.min(frames - written, available);
        for (let i = 0; i < take; i++) {
          for (let channel = 0; channel < out.numberOfChannels; channel++) {
            const source = Math.min(channel, chunk.channels - 1);
            out.getChannelData(channel)[written + i] = chunk.data[(chunk.offset + i) * chunk.channels + source] ?? 0;
          }
        }
        chunk.offset += take;
        written += take;
        if (chunk.offset >= total) chunks.shift();
      }
    };
    processor.connect(gain).connect(context.destination);
    await context.resume();
    return new PcmPlayer(
      context,
      processor,
      gain,
      (samples, channels) => {
        chunks.push({ data: samples, channels, offset: 0 });
        if (chunks.length > 64) chunks.shift();
      },
      () => {
        processor.onaudioprocess = null;
      },
    );
  }

  push(payload: Uint8Array, sampleRate: number, channels: number, encoding: "f32" | "pcm16"): void {
    let samples: Float32Array;
    if (encoding === "f32") {
      const copy = payload.byteOffset === 0 && payload.byteLength === payload.buffer.byteLength
        ? payload.buffer
        : payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength);
      samples = new Float32Array(copy, 0, Math.floor(copy.byteLength / 4));
    } else {
      const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const count = Math.floor(payload.byteLength / 2);
      samples = new Float32Array(count);
      for (let i = 0; i < count; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
    }
    if (channels < 1 || channels > 2) return;
    const adjusted = resample(samples, channels, sampleRate, this.context.sampleRate);
    this.enqueue(adjusted, channels);
  }

  setMuted(muted: boolean): void {
    this.gain.gain.value = muted ? 0 : 1;
  }

  /**
   * Routes playback to a chosen output. AudioContext.setSinkId is not
   * available in every browser; false means the default output is still
   * playing, so the caller can show a non-fatal warning.
   */
  async setSinkId(deviceId: string): Promise<boolean> {
    const context = this.context as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (typeof context.setSinkId !== "function") return false;
    try {
      await context.setSinkId(sinkIdTarget(deviceId));
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    try {
      this.stopNode();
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

export async function startMicCapture(
  onFrame: (pcm16: ArrayBuffer) => void,
  options: { deviceId?: string; onEnded?: () => void } = {},
): Promise<MicCapture> {
  const audio: MediaTrackConstraints = {
    channelCount: 1,
    sampleRate: 48_000,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  };
  if (options.deviceId && options.deviceId !== "default") {
    audio.deviceId = { exact: options.deviceId };
  }
  if (!navigator.mediaDevices?.getUserMedia) throw secureContextError();

  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  try {
    const activeStream = await navigator.mediaDevices.getUserMedia({ audio });
    stream = activeStream;
    const activeContext = new AudioContext({ sampleRate: 48_000, latencyHint: "interactive" });
    context = activeContext;
    const source = activeContext.createMediaStreamSource(activeStream);
    const silent = activeContext.createGain();
    silent.gain.value = 0;
    const fallback = () => {
      const processor = activeContext.createScriptProcessor(4096, 1, 1);
      const buffer = new Float32Array(4800);
      let fill = 0;
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        for (let i = 0; i < input.length; i++) {
          buffer[fill++] = input[i] ?? 0;
          if (fill === buffer.length) {
            onFrame(floatToPcm16(buffer));
            fill = 0;
          }
        }
      };
      source.connect(processor).connect(silent).connect(activeContext.destination);
      return {
        node: processor as AudioNode,
        detach: () => {
          processor.onaudioprocess = null;
        },
      };
    };
    let capture: { node: AudioNode; detach: () => void };
    if (activeContext.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      try {
        await activeContext.audioWorklet.addModule(WORKLET_URL);
        const worklet = new AudioWorkletNode(activeContext, "netplus-mic-chunker");
        worklet.port.onmessage = (event) => onFrame(floatToPcm16(event.data as Float32Array));
        source.connect(worklet).connect(silent).connect(activeContext.destination);
        capture = {
          node: worklet,
          detach: () => {
            worklet.port.onmessage = null;
          },
        };
      } catch {
        capture = fallback();
      }
    } else {
      capture = fallback();
    }
    await activeContext.resume();
    const track = activeStream.getAudioTracks()[0] ?? null;
    let stopped = false;
    let disposed = false;

    function dispose(): void {
      if (disposed) return;
      disposed = true;
      stopped = true;
      track?.removeEventListener("ended", onTrackEnded);
      activeStream.getTracks().forEach((item) => item.stop());
      capture.detach();
      source.disconnect();
      capture.node.disconnect();
      silent.disconnect();
      void activeContext.close().catch(() => undefined);
    }

    function onTrackEnded(): void {
      if (stopped) return;
      dispose();
      options.onEnded?.();
    }

    track?.addEventListener("ended", onTrackEnded);
    return { stop: dispose };
  } catch (error) {
    stream?.getTracks().forEach((item) => item.stop());
    await context?.close().catch(() => undefined);
    throw error;
  }
}
