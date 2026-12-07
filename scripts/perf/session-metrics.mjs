import pg from "pg";

/**
 * Summarize the real per-session metrics the host agent reports (FPS, encode
 * time, bandwidth). This is a NetPlus-only measurement, not input-to-photon
 * and not an RDP/TSplus comparison.
 *
 * DATABASE_URL=postgres://... node scripts/perf/session-metrics.mjs [limit]
 */
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}
const limit = Math.min(1000, Math.max(1, Number(process.argv[2] ?? "200")));
const client = new pg.Client({ connectionString });
await client.connect();
try {
  const result = await client.query(
    `SELECT id, metadata
       FROM sessions
      WHERE metadata ? 'fps' OR metadata ? 'encodeMs'
      ORDER BY created_at DESC
      LIMIT $1`,
    [limit],
  );
  const rows = result.rows.map((row) => row.metadata ?? {}).filter((metadata) => typeof metadata.fps === "number");
  if (rows.length === 0) {
    console.log("No sessions with metrics found.");
    process.exit(0);
  }
  const percentile = (values, p) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
  };
  const summarize = (key) => {
    const values = rows.map((row) => row[key]).filter((value) => typeof value === "number");
    if (!values.length) return null;
    return {
      n: values.length,
      p50: percentile(values, 50),
      p95: percentile(values, 95),
      min: Math.min(...values),
      max: Math.max(...values),
    };
  };
  console.log(JSON.stringify({
    sessions: rows.length,
    fps: summarize("fps"),
    encodeMs: summarize("encodeMs"),
    bytesPerSecond: summarize("bytesPerSecond"),
    codecs: rows.reduce((counts, row) => {
      const codec = typeof row.codec === "string" ? row.codec : "unknown";
      counts[codec] = (counts[codec] ?? 0) + 1;
      return counts;
    }, {}),
    note: "Agent-reported metrics; not input-to-photon and not an RDP/TSplus comparison.",
  }, null, 2));
} finally {
  await client.end();
}
