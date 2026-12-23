import "dotenv/config";
import { loadConfig } from "../config.js";
import { createDb } from "./index.js";
import { seedDatabase } from "./seed.js";

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
try {
  const result = await seedDatabase(db, {
    adminUsername: config.SEED_ADMIN_USERNAME,
    adminPassword: config.SEED_ADMIN_PASSWORD || undefined,
  });
  if (result.createdAdmin) {
    console.log(`[seed] organization=${result.orgId}`);
    console.log(`[seed] admin username: ${result.adminUsername}`);
    if (result.adminPassword) {
      console.log(`[seed] one-time bootstrap password: ${result.adminPassword}`);
      console.log("[seed] Store it now; it is not persisted in plaintext and must be changed at first login.");
    } else {
      console.log("[seed] password taken from SEED_ADMIN_PASSWORD; change it at first login.");
    }
  } else {
    console.log("[seed] organization already has a user; no admin created.");
  }
} finally {
  await db.end();
}
