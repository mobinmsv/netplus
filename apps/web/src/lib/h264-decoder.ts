/**
 * Browser H.264 decoder for the WebSocket frame transport.
 *
 * The host agent sends Annex B access units with in-band SPS/PPS; WebCodecs
 * accepts those directly, so no avcC description or MSE/fMP4 muxing is needed.
 * A new decoder is configured only for a keyframe; delta frames that arrive
 * before one are dropped. The JPEG canvas remains the fallback path.
 */

export interface H264Frame {
  data: Uint8Array;
  key: boolean;
  seq: number;
  width: number;
  height: number;
}

export interface H264Renderer {
  decode(frame: H264Frame): void;
  close(): void;
}

/** Baseline profile, level 4.0: covers window sizes up to 1920x1080. */
const CODEC = "avc1.420028";

export function h264Supported(): boolean {
  return typeof VideoDecoder !== "undefined" && typeof EncodedVideoChunk !== "undefined";
}

export function createH264Renderer(onFrame: (frame: VideoFrame) => void, onError: (reason: string) => void): H264Renderer {
  let decoder: VideoDecoder | null = null;
  let width = 0;
  let height = 0;
  let closed = false;
  let failed = false;

  const fail = (reason: string): void => {
    if (failed || closed) return;
    failed = true;
    try {
      decoder?.close();
    } catch {
      /* already closed */
    }
    decoder = null;
    onError(reason);
  };

  const configure = (nextWidth: number, nextHeight: number): void => {
    if (decoder) {
      try {
        decoder.close();
      } catch {
        /* already closed */
      }
    }
    decoder = new VideoDecoder({
      output: (frame) => {
        if (closed || failed) {
          frame.close();
          return;
        }
        onFrame(frame);
      },
      error: (error) => fail(error.message || "decoder_error"),
    });
    try {
      // In-band SPS/PPS: WebCodecs defaults to avcC, so Annex B must be stated.
      const config = { codec: CODEC, optimizeForLatency: true, avc: { format: "annexb" as const } };
      decoder.configure(config as VideoDecoderConfig);
    } catch (error) {
      fail(error instanceof Error ? error.message : "decoder_configure_failed");
      return;
    }
    width = nextWidth;
    height = nextHeight;
  };

  return {
    decode(frame: H264Frame): void {
      if (closed || failed || frame.width < 2 || frame.height < 2) return;
      if (!decoder) {
        if (!frame.key) return;
        configure(frame.width, frame.height);
      } else if (frame.width !== width || frame.height !== height) {
        // The agent restarts its encoder after a resize, so only a keyframe can
        // begin the new resolution.
        if (!frame.key) {
          try {
            decoder.close();
          } catch {
            /* already closed */
          }
          decoder = null;
          return;
        }
        configure(frame.width, frame.height);
      }
      if (!decoder || failed) return;
      try {
        decoder.decode(
          new EncodedVideoChunk({
            type: frame.key ? "key" : "delta",
            timestamp: frame.seq * 1000,
            data: frame.data,
          }),
        );
      } catch (error) {
        fail(error instanceof Error ? error.message : "decode_failed");
      }
    },
    close(): void {
      closed = true;
      try {
        decoder?.close();
      } catch {
        /* already closed */
      }
      decoder = null;
    },
  };
}
