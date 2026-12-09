#!/usr/bin/env node
/**
 * Small, bounded control-plane load/soak probe for the Phase 7 release record.
 *
 * This is NOT a multi-user session benchmark: it exercises an HTTP endpoint
 * (default /health) and reports request latency/RPS/errors. Session load, RDS
 * and concurrent Windows applications require a licensed host and are BLOCKED.
 */
import os from "node:os";

const baseUrl = (process.env.NETPLUS_LOAD_URL ?? "http://127.0.0.1:8080").replace(/\/+$/, "");
const path = process.env.NETPLUS_LOAD_PATH ?? "/health";
const durationSeconds = Math.min(300, Math.max(5, Number(process.env.NETPLUS_LOAD_DURATION_SECONDS ?? "30")));
const concurrency = Math.min(100, Math.max(1, Math.round(Number(process.env.NETPLUS_LOAD_CONCURRENCY ?? "10"))));
const timeoutMs = Math.min(30_000, Math.max(1_000, Number(process.env.NETPLUS_LOAD_TIMEOUT_MS ?? "5000")));
const target = `${baseUrl}${path}`;

const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
};

const latencies = [];
let errors = 0;
let non2xx = 0;
let requests = 0;
const startedAt = Date.now();
const deadline = startedAt + durationSeconds * 1000;

async function worker() {
  while (Date.now() < deadline) {
    const started = performance.now();
    try {
      const response = await fetch(target, {
        method: "GET",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "user-agent": "netplus-phase7-load-probe" },
      });
      await response.arrayBuffer();
      requests++;
      if (!response.ok) non2xx++;
    } catch {
      errors++;
    } finally {
      latencies.push(performance.now() - started);
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, () => worker()));
const elapsedSeconds = (Date.now() - startedAt) / 1000;
const result = {
  target,
  durationSeconds: Number(elapsedSeconds.toFixed(2)),
  concurrency,
  timeoutMs,
  requests,
  errors,
  non2xx,
  rps: Number((requests / elapsedSeconds).toFixed(2)),
  p50Ms: percentile(latencies, 50),
  p95Ms: percentile(latencies, 95),
  p99Ms: percentile(latencies, 99),
  maxMs: latencies.length ? latencies.reduce((maximum, value) => Math.max(maximum, value), 0) : null,
  host: { platform: os.platform(), release: os.release(), arch: os.arch(), cpu: os.cpus()[0]?.model ?? "unknown" },
  note: "Control-plane HTTP endpoint only. Not a multi-user/session/RDS benchmark and not a WAN measurement.",
};
console.log(JSON.stringify(result, null, 2));
