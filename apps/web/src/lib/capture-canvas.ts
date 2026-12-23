export interface CaptureCanvasContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, width: number, height: number): void;
  drawImage(source: CanvasImageSource, dx: number, dy: number, dWidth: number, dHeight: number): void;
}

/**
 * Paints one opaque frame into the recording canvas. Clearing to black first
 * prevents pixels that are newly transparent in the remote canvas (e.g. RAIL
 * uncovered areas) from leaving the previous frame visible as ghosting.
 */
export function drawCaptureFrame(
  context: CaptureCanvasContext,
  source: CanvasImageSource,
  width: number,
  height: number,
): void {
  context.fillStyle = "#000";
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
}
