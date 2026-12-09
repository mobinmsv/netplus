#!/usr/bin/env node
/**
 * Summarize NETPLUS_FRAME_TRACE JSONL from the host agent.
 *
 * Usage: node research/competitive/experiments/E-002/summarize-trace.mjs <agent.log>
 */
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: summarize-trace.mjs <agent.log>");
  process.exit(2);
}

const traces = [];
for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
  const index = line.indexOf("[frame-trace] ");
  if (index < 0) continue;
  try {
    traces.push(JSON.parse(line.slice(index + "[frame-trace] ".length)));
  } catch {
    /* ignore a partial line */
  }
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

function summarize(name, values) {
  return {
    stage: name,
    count: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
  };
}

const sent = traces.filter((trace) => trace.sendAt !== undefined && !trace.dropped);
const byFormat = {};
for (const format of [...new Set(sent.map((trace) => trace.format))]) {
  const group = sent.filter((trace) => trace.format === format);
  byFormat[format] = {
    frames: group.length,
    stages: [
      summarize("inputToCaptureMs", group.filter((t) => t.inputToCaptureMs !== undefined).map((t) => t.inputToCaptureMs)),
      summarize("loopToCaptureMs", group.filter((t) => t.loopStart !== undefined && t.captureStart !== undefined).map((t) => t.captureStart - t.loopStart)),
      summarize("refreshMs", group.filter((t) => t.refreshStart !== undefined && t.refreshEnd !== undefined).map((t) => t.refreshEnd - t.refreshStart)),
      summarize("captureMs", group.filter((t) => t.captureEnd !== undefined).map((t) => t.captureEnd - t.captureStart)),
      summarize("pushWaitMs", group.filter((t) => t.pushAt !== undefined && t.captureEnd !== undefined).map((t) => t.pushAt - t.captureEnd)),
      summarize("encodeMs", group.filter((t) => t.outputAt !== undefined && t.pushAt !== undefined).map((t) => t.outputAt - t.pushAt)),
      summarize("sendQueueMs", group.filter((t) => t.sendAt !== undefined && t.outputAt !== undefined).map((t) => t.sendAt - t.outputAt)),
      summarize("agentTotalMs", group.filter((t) => t.sendAt !== undefined).map((t) => t.sendAt - t.captureStart)),
    ],
  };
}
console.log(JSON.stringify({
  file,
  traces: traces.length,
  sent: sent.length,
  dropped: traces.filter((trace) => trace.dropped).length,
  sources: [...new Set(sent.map((trace) => trace.source))],
  byFormat,
}, null, 2));
