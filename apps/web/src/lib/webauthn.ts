import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { ApiError, del, get, post } from "./api";
import type { User, WebAuthnCredential } from "./types";

export interface CeremonyOptions<TOptions> {
  challengeId: string;
  options: TOptions;
}

/** WebAuthn is only exposed by the browser on secure contexts (or localhost). */
export function passkeysSupported(): boolean {
  try {
    return typeof window !== "undefined" && browserSupportsWebAuthn();
  } catch {
    return false;
  }
}

export async function loginWithPasskey(identifier?: string): Promise<User> {
  const ceremony = await post<CeremonyOptions<PublicKeyCredentialRequestOptionsJSON>>(
    "/auth/webauthn/login/options",
    identifier ? { identifier } : {},
  );
  const credential = await startAuthentication({ optionsJSON: ceremony.options });
  const result = await post<{ user: User }>("/auth/webauthn/login/verify", {
    challengeId: ceremony.challengeId,
    credential,
  });
  return result.user;
}

export async function enrollPasskey(label?: string): Promise<WebAuthnCredential> {
  const ceremony = await post<CeremonyOptions<PublicKeyCredentialCreationOptionsJSON>>("/auth/webauthn/register/options");
  const credential = await startRegistration({ optionsJSON: ceremony.options });
  const result = await post<{ credential: WebAuthnCredential }>("/auth/webauthn/register/verify", {
    challengeId: ceremony.challengeId,
    credential,
    ...(label?.trim() ? { label: label.trim() } : {}),
  });
  return result.credential;
}

export async function listPasskeys(): Promise<WebAuthnCredential[]> {
  const result = await get<{ credentials: WebAuthnCredential[] }>("/auth/webauthn/credentials");
  return result.credentials;
}

export async function removePasskey(id: string): Promise<void> {
  await del(`/auth/webauthn/credentials/${encodeURIComponent(id)}`);
}

/** Maps browser/WebAuthn failures to a short, safe Persian message. */
export function passkeyErrorMessage(error: unknown, fallback = "عملیات پاسکی ناموفق بود"): string {
  if (error instanceof ApiError) return error.message;
  const name = error instanceof Error ? error.name : "";
  const code = (error as { code?: string } | null)?.code ?? "";
  if (name === "NotAllowedError" || name === "AbortError" || code === "ERROR_CEREMONY_ABORTED") {
    return "عملیات پاسکی لغو شد یا زمان آن به پایان رسید";
  }
  if (name === "InvalidStateError" || code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") {
    return "این پاسکی از قبل روی حساب شما ثبت شده است";
  }
  if (name === "SecurityError") return "این دامنه برای استفاده از پاسکی امن نیست";
  if (name === "NotSupportedError") return "این مرورگر یا دستگاه از پاسکی پشتیبانی نمی‌کند";
  return fallback;
}
