/**
 * Opt-in, high-resolution frame trace for capture/encode latency work.
 *
 * Enable with NETPLUS_FRAME_TRACE=1. Each line is a JSON object on stderr so a
 * benchmark can redirect it without mixing with normal agent logs. Timestamps
 * are performance.now() in the agent process; compare only within one run.
 */
export interface FrameTrace {
  id: string;
  sessionId: string;
  format: string;
  source: string;
  captureStart: number;
  /** Time from the last delivered input event to this capture start. */
  inputToCaptureMs?: number;
  loopStart?: number;
  refreshStart?: number;
  refreshEnd?: number;
  captureEnd?: number;
  encodeEnd?: number;
  pushAt?: number;
  outputAt?: number;
  sendAt?: number;
  bytes?: number;
  dropped?: string;
}

export function frameTraceEnabled(): boolean {
  return process.env.NETPLUS_FRAME_TRACE === "1";
}

export function writeFrameTrace(trace: FrameTrace): void {
  process.stderr.write(`[frame-trace] ${JSON.stringify(trace)}\n`);
}
