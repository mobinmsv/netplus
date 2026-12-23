/**
 * Transient per-tab credential cache for RDP auto-login.
 *
 * Never writes to Web Storage, IndexedDB, cookies, the server or logs. Values
 * live only in this module's memory and expire with the tab session.
 */

const TTL_MS = 30 * 60 * 1000;

interface Entry {
  password: string;
  expiresAt: number;
}

const portalPasswords = new Map<string, Entry>();
const windowsPasswords = new Map<string, Entry>();

function put(map: Map<string, Entry>, key: string, password: string): void {
  if (!key || !password) return;
  map.set(key, { password, expiresAt: Date.now() + TTL_MS });
}

function take(map: Map<string, Entry>, key: string): string | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return null;
  }
  return entry.password;
}

export function rememberPortalPassword(userId: string, password: string): void {
  put(portalPasswords, userId, password);
}

export function recallPortalPassword(userId: string): string | null {
  return take(portalPasswords, userId);
}

export function forgetPortalPassword(userId: string): void {
  portalPasswords.delete(userId);
}

export function windowsCredentialKey(domain: string, username: string): string {
  const normalizedDomain = (domain ?? "").trim().toUpperCase();
  const normalizedUser = (username ?? "").trim().toUpperCase();
  return normalizedDomain ? `${normalizedDomain}\\${normalizedUser}` : normalizedUser;
}

export function rememberWindowsPassword(key: string, password: string): void {
  put(windowsPasswords, key.trim().toUpperCase(), password);
}

export function recallWindowsPassword(key: string): string | null {
  return take(windowsPasswords, key.trim().toUpperCase());
}

export function forgetWindowsPassword(key: string): void {
  windowsPasswords.delete(key.trim().toUpperCase());
}

export function clearSessionCredentials(): void {
  portalPasswords.clear();
  windowsPasswords.clear();
}
