/**
 * NetPlus audio worklets, served same-origin so the portal's strict
 * script-src CSP allows them. Keep the processor names in sync with
 * apps/web/src/lib/pcm-audio.ts.
 */

class NetPlusPcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunks = [];
    this.offset = 0;
    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data) return;
      if (data.stop) {
        this.chunks = [];
        this.offset = 0;
        return;
      }
      if (data.data instanceof Float32Array) {
        this.chunks.push(data);
        if (this.chunks.length > 64) {
          this.chunks.shift();
          this.offset = 0;
        }
      }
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
      if (available <= 0) {
        this.chunks.shift();
        this.offset = 0;
        continue;
      }
      const take = Math.min(frames - written, available);
      for (let i = 0; i < take; i++) {
        for (let channel = 0; channel < out.length; channel++) {
          const source = Math.min(channel, channels - 1);
          out[channel][written + i] = chunk.data[(this.offset + i) * channels + source];
        }
      }
      this.offset += take;
      written += take;
      if (this.offset >= total) {
        this.chunks.shift();
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor("netplus-pcm-player", NetPlusPcmPlayer);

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
registerProcessor("netplus-mic-chunker", NetPlusMicChunker);
