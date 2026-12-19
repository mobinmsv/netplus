import type { NetworkSettingsInput } from "@netplus/shared";

/**
 * Build the exact PUT contract. The API schema is strict, so view metadata
 * (`updatedAt`, `updatedBy`) or DOM-only fields must never be spread in.
 */
export function toNetworkSettingsPayload(
  form: NetworkSettingsInput,
  tlsPortText: string,
): NetworkSettingsInput {
  return {
    bindMode: form.bindMode,
    httpPort: Number(form.httpPort),
    tlsPort: tlsPortText.trim() === "" ? null : Number(tlsPortText),
    publicOrigin: form.publicOrigin,
    firewallOptIn: form.firewallOptIn,
  };
}
