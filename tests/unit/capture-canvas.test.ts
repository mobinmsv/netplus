import { describe, expect, it } from "vitest";
import { drawCaptureFrame } from "../../apps/web/src/lib/capture-canvas.js";

describe("recording capture frame", () => {
  it("fills the previous frame opaque black before drawing the new frame", () => {
    const calls: string[] = [];
    const context = {
      fillStyle: "#fff",
      fillRect(x: number, y: number, width: number, height: number) {
        calls.push(`fill:${this.fillStyle}:${x},${y},${width},${height}`);
      },
      drawImage(_source: CanvasImageSource, x: number, y: number, width: number, height: number) {
        calls.push(`draw:${x},${y},${width},${height}`);
      },
    };
    const source = {} as CanvasImageSource;
    drawCaptureFrame(context, source, 640, 360);
    expect(calls).toEqual(["fill:#000:0,0,640,360", "draw:0,0,640,360"]);
  });
});
