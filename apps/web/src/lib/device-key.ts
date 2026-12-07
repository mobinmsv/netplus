/**
 * Trusted-browser key material.
 *
 * The private key is non-extractable and stored in IndexedDB together with the
 * public JWK. The server stores only the public JWK. This is software-backed
 * trust, not hardware attestation. It requires a secure context (HTTPS or
 * localhost).
 */

const DB_NAME = "netplus-device";
const STORE = "keys";
const MESSAGE_PREFIX = "netplus-device-v1\n";
const KEY_LOCK = "netplus-device-key";

interface StoredKey {
  privateKey: CryptoKey;
  publicKeyJwk: JsonWebKey;
}

export function deviceKeySupported(): boolean {
  return Boolean(
    typeof window !== "undefined" &&
      window.isSecureContext &&
      globalThis.crypto?.subtle &&
      typeof indexedDB !== "undefined",
  );
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb_open_failed"));
  });
}

async function readKey(userId: string): Promise<StoredKey | null> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(userId);
      request.onsuccess = () => resolve((request.result as StoredKey | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error("indexeddb_read_failed"));
    });
  } finally {
    db.close();
  }
}

async function writeKey(userId: string, key: StoredKey): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(key, userId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("indexeddb_write_failed"));
    });
  } finally {
    db.close();
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Browser JWKs include `ext`/`key_ops`; the server schema accepts only these four. */
function publicJwk(jwk: JsonWebKey): JsonWebKey {
  if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.x || !jwk.y) {
    throw new Error("DEVICE_KEY_INVALID");
  }
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
}

async function withKeyLock<T>(action: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks?.request) return locks.request(KEY_LOCK, action);
  return action();
}

/** Generate or load the per-user P-256 key and return its public JWK. */
export async function createOrGetDeviceKey(userId: string): Promise<JsonWebKey> {
  if (!deviceKeySupported()) throw new Error("DEVICE_KEY_UNSUPPORTED");
  return withKeyLock(async () => {
    const existing = await readKey(userId);
    if (existing) return publicJwk(existing.publicKeyJwk);
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    );
    // The private key is non-extractable; export only the public half.
    const jwk = publicJwk(await crypto.subtle.exportKey("jwk", pair.publicKey));
    await writeKey(userId, { privateKey: pair.privateKey, publicKeyJwk: jwk });
    return jwk;
  });
}

/** Sign the server challenge; returns base64url raw IEEE-P1363 r||s. */
export async function signDeviceChallenge(userId: string, challenge: string): Promise<string> {
  if (!deviceKeySupported()) throw new Error("DEVICE_KEY_UNSUPPORTED");
  const stored = await readKey(userId);
  if (!stored) throw new Error("DEVICE_KEY_MISSING");
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    stored.privateKey,
    new TextEncoder().encode(`${MESSAGE_PREFIX}${challenge}`),
  );
  return base64Url(new Uint8Array(signature));
}

export async function forgetDeviceKey(userId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(userId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("indexeddb_delete_failed"));
    });
  } finally {
    db.close();
  }
}
