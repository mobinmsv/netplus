import { webcrypto, type JsonWebKey } from "node:crypto";

/**
 * Test-only software stand-in for the browser's non-extractable WebCrypto
 * P-256 key. `subtle.sign` emits a raw P1363 r||s signature, exactly like a
 * real browser, so the production verifier is exercised without a UI.
 */
export interface SoftDevicePublicJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

const subtle = webcrypto.subtle;

export const deviceSignedMessage = (challenge: string): Buffer =>
  Buffer.from(`netplus-device-v1\n${challenge}`, "utf8");

export class SoftDeviceKey {
  private constructor(
    private readonly privateKey: CryptoKey,
    readonly publicJwk: SoftDevicePublicJwk,
  ) {}

  static async create(): Promise<SoftDeviceKey> {
    const pair = (await subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const publicJwk = (await subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
    if (!publicJwk.x || !publicJwk.y) throw new Error("soft device key missing coordinates");
    return new SoftDeviceKey(pair.privateKey, {
      kty: "EC",
      crv: "P-256",
      x: publicJwk.x,
      y: publicJwk.y,
    });
  }

  /** Raw P1363 (64-byte) ECDSA signature, base64url. */
  async sign(challenge: string): Promise<string> {
    const raw = await subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      this.privateKey,
      deviceSignedMessage(challenge),
    );
    return Buffer.from(raw).toString("base64url");
  }

}
