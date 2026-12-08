import { createHmac, randomBytes } from "node:crypto";
import type { WebRtcIceServer } from "@netplus/shared";

/**
 * ICE/TURN configuration shared by the availability advertisement and the
 * server-side WebRTC bridge. TURN credentials are short-lived coturn REST
 * credentials: username = "<unix-expiry>:<nonce>", credential =
 * base64(HMAC-SHA1(static-auth-secret, username)).
 */
export const TURN_MIN_TTL_SECONDS = 300;
export const TURN_MAX_TTL_SECONDS = 86_400;
export const TURN_DEFAULT_TTL_SECONDS = 3_600;
const TURN_SECRET_MIN_LENGTH = 16;
const MAX_STATIC_SERVERS = 4;
const MAX_TURN_URLS = 4;
const MAX_COMBINED_SERVERS = 6;
const ICE_URL = /^(?:stun|stuns|turn|turns):\S+$/i;
const TURN_URL = /^turns?:\S+$/i;
const TURN_NONCE = /^[A-Za-z0-9_-]{4,64}$/;

export interface IceEnvironment {
  WEBRTC_ICE_SERVERS?: string;
  TURN_URLS?: string;
  TURN_SHARED_SECRET?: string;
  TURN_TTL_SECONDS?: string;
}

function normalizeUrls(value: unknown): string | string[] | null {
  if (typeof value === "string") {
    const url = value.trim();
    return ICE_URL.test(url) ? url : null;
  }
  if (Array.isArray(value)) {
    const urls = value
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim())
      .filter((entry) => ICE_URL.test(entry))
      .slice(0, MAX_TURN_URLS);
    return urls.length > 0 ? urls : null;
  }
  return null;
}

export function parseIceServerList(raw?: string): WebRtcIceServer[] {
  const value = raw?.trim();
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) {
      const servers: WebRtcIceServer[] = [];
      for (const entry of parsed) {
        if (!entry || typeof entry !== "object") continue;
        const urls = normalizeUrls((entry as { urls?: unknown }).urls);
        if (!urls) continue;
        const username = (entry as { username?: unknown }).username;
        const credential = (entry as { credential?: unknown }).credential;
        servers.push({
          urls,
          ...(typeof username === "string" && username.length > 0 && username.length <= 256 ? { username } : {}),
          ...(typeof credential === "string" && credential.length > 0 && credential.length <= 512 ? { credential } : {}),
        });
        if (servers.length >= MAX_STATIC_SERVERS) break;
      }
      return servers;
    }
  } catch {
    /* fall through to the comma-separated form */
  }
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => ICE_URL.test(entry))
    .slice(0, MAX_STATIC_SERVERS)
    .map((urls) => ({ urls }));
}

export function parseTurnUrls(raw?: string): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => TURN_URL.test(entry))
    .slice(0, MAX_TURN_URLS);
}

export function clampTurnTtl(value?: string | number): number {
  if (typeof value === "string" && value.trim() === "") return TURN_DEFAULT_TTL_SECONDS;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return TURN_DEFAULT_TTL_SECONDS;
  return Math.min(TURN_MAX_TTL_SECONDS, Math.max(TURN_MIN_TTL_SECONDS, Math.round(parsed)));
}

export function buildTurnCredentials(options: {
  secret: string;
  urls: string[];
  ttlSeconds?: string | number;
  nowSeconds?: number;
  nonce?: string;
}): WebRtcIceServer[] {
  const secret = options.secret.trim();
  if (secret.length < TURN_SECRET_MIN_LENGTH) return [];
  const urls = options.urls
    .map((entry) => entry.trim())
    .filter((entry) => TURN_URL.test(entry))
    .slice(0, MAX_TURN_URLS);
  if (urls.length === 0) return [];
  const ttl = clampTurnTtl(options.ttlSeconds);
  const now = Number.isFinite(options.nowSeconds)
    ? Math.floor(options.nowSeconds!)
    : Math.floor(Date.now() / 1000);
  const nonce = options.nonce && TURN_NONCE.test(options.nonce)
    ? options.nonce
    : randomBytes(8).toString("hex");
  const username = `${now + ttl}:${nonce}`;
  const credential = createHmac("sha1", secret).update(username).digest("base64");
  return [{ urls, username, credential }];
}

export function buildIceServers(env: IceEnvironment | NodeJS.ProcessEnv = process.env): WebRtcIceServer[] {
  const source = env as IceEnvironment;
  const staticServers = parseIceServerList(source.WEBRTC_ICE_SERVERS);
  const turnUrls = parseTurnUrls(source.TURN_URLS);
  const dynamic = turnUrls.length > 0
    ? buildTurnCredentials({
        secret: source.TURN_SHARED_SECRET ?? "",
        urls: turnUrls,
        ttlSeconds: source.TURN_TTL_SECONDS,
      })
    : [];
  return [...staticServers, ...dynamic].slice(0, MAX_COMBINED_SERVERS);
}
