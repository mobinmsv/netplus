import { z } from "zod";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";

// The monorepo scripts execute with cwd=apps/api, while operators usually keep
// .env at the repository root. Load the first existing file without overriding
// variables that were explicitly exported by the process supervisor.
const envCandidates = [
  process.env.DOTENV_CONFIG_PATH,
  resolve(process.cwd(), ".env"),
  resolve(process.cwd(), "../../.env"),
].filter((v): v is string => Boolean(v));
for (const candidate of envCandidates) {
  if (existsSync(candidate)) {
    loadDotenv({ path: candidate, override: false, quiet: true });
    break;
  }
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().default("127.0.0.1"),
  PUBLIC_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.string().default("postgres://postgres@localhost:5432/netplus"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  SESSION_SECRET: z.string().min(32).default("netplus-development-secret-change-me"),
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10000).default(10),
  CONTROL_KEY_DIR: z.string().default(".data/keys"),
  TRUST_PROXY: z
    .string()
    .default("false")
    .transform((v) => v === "true"),
  SEED_ADMIN_EMAIL: z.string().email().default("admin@netplus.local"),
  SEED_ADMIN_PASSWORD: z.string().default(""),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  METRICS_TOKEN: z.string().min(16).max(200).optional(),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  isProduction: boolean;
  isTest: boolean;
  sessionTtlMs: number;
  keyDir: string;
  secureCookies: boolean;
};

export interface ControlKeys {
  privateKeyPem: string;
  publicKeyPem: string;
}

/** Configuration after asynchronous key material has been loaded. */
export type RuntimeConfig = AppConfig & { controlKeys: ControlKeys };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const value = parsed.data;
  if (value.NODE_ENV === "production" && /change[-_ ]?me|development|example|replace[-_ ]?with/i.test(value.SESSION_SECRET)) {
    throw new Error("SESSION_SECRET must be a real random secret in production (no development/example placeholder)");
  }
  if (value.NODE_ENV === "production" && value.COOKIE_SECURE === false) {
    throw new Error("COOKIE_SECURE cannot be disabled in production");
  }
  return {
    ...value,
    isProduction: value.NODE_ENV === "production",
    isTest: value.NODE_ENV === "test",
    sessionTtlMs: value.SESSION_TTL_HOURS * 60 * 60 * 1000,
    keyDir: resolve(value.CONTROL_KEY_DIR),
    secureCookies: value.COOKIE_SECURE ?? value.NODE_ENV === "production",
  };
}
