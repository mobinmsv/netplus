import "dotenv/config";
import { loadConfig } from "../config.js";
import { createDb } from "./index.js";
import { migrate } from "./migrate.js";

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
try {
  const result = await migrate(db);
  console.log(`[migrate] applied=${result.applied.length} skipped=${result.skipped.length}`);
  if (result.applied.length) console.log(`[migrate] ${result.applied.join(", ")}`);
} finally {
  await db.end();
}
