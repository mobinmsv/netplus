import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";

/**
 * Minimal software authenticator used only by the integration tests. It
 * produces real WebAuthn attestation/assertion structures (ES256, "none"
 * attestation) so the production server verifies them with SimpleWebAuthn
 * exactly as it would verify a browser. It is not used by the application.
 */
export interface SoftAuthenticatorOptions {
  rpId: string;
  origin: string;
}

function cborHead(major: number, value: number): Buffer {
  if (!Number.isInteger(value) || value < 0) throw new Error("cborHead expects a non-negative integer");
  if (value < 24) return Buffer.from([(major << 5) | value]);
  if (value < 0x100) return Buffer.from([(major << 5) | 24, value]);
  if (value < 0x10000) {
    const buffer = Buffer.alloc(3);
    buffer[0] = (major << 5) | 25;
    buffer.writeUInt16BE(value, 1);
    return buffer;
  }
  const buffer = Buffer.alloc(5);
  buffer[0] = (major << 5) | 26;
  buffer.writeUInt32BE(value, 1);
  return buffer;
}

const cborUint = (value: number): Buffer => cborHead(0, value);
const cborInt = (value: number): Buffer => (value >= 0 ? cborUint(value) : cborHead(1, -1 - value));
const cborBytes = (value: Buffer): Buffer => Buffer.concat([cborHead(2, value.length), value]);
const cborText = (value: string): Buffer => {
  const encoded = Buffer.from(value, "utf8");
  return Buffer.concat([cborHead(3, encoded.length), encoded]);
};
const cborMap = (entries: [Buffer, Buffer][]): Buffer =>
  Buffer.concat([cborHead(5, entries.length), ...entries.flat()]);

function coseEc2PublicKey(publicKey: KeyObject): Buffer {
  const jwk = publicKey.export({ format: "jwk" }) as { x?: string; y?: string };
  if (!jwk.x || !jwk.y) throw new Error("Soft authenticator: missing EC P-256 coordinates");
  return cborMap([
    [cborInt(1), cborInt(2)], // kty: EC2
    [cborInt(3), cborInt(-7)], // alg: ES256
    [cborInt(-1), cborInt(1)], // crv: P-256
    [cborInt(-2), cborBytes(Buffer.from(jwk.x, "base64url"))],
    [cborInt(-3), cborBytes(Buffer.from(jwk.y, "base64url"))],
  ]);
}

export class SoftAuthenticator {
  readonly credentialId: Buffer;
  readonly userId: string;
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;
  private readonly rpId: string;
  private readonly origin: string;
  private counter = 0;

  constructor(options: SoftAuthenticatorOptions & { userId: string; credentialId?: Buffer }) {
    this.rpId = options.rpId;
    this.origin = options.origin;
    this.userId = options.userId;
    this.credentialId = options.credentialId ?? randomBytes(24);
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = privateKey;
    this.publicKey = publicKey;
  }

  private clientDataJSON(type: "webauthn.create" | "webauthn.get", challenge: string): Buffer {
    return Buffer.from(
      JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }),
      "utf8",
    );
  }

  private authData(counter: number, attestedCredential?: Buffer): Buffer {
    const rpIdHash = createHash("sha256").update(this.rpId).digest();
    const flags = attestedCredential ? 0x45 : 0x05; // UP + UV (+ AT for registration)
    const counterBuffer = Buffer.alloc(4);
    counterBuffer.writeUInt32BE(counter >>> 0);
    return Buffer.concat([rpIdHash, Buffer.from([flags]), counterBuffer, attestedCredential ?? Buffer.alloc(0)]);
  }

  registrationResponse(challenge: string): RegistrationResponseJSON {
    const credentialIdB64 = this.credentialId.toString("base64url");
    const attestedCredential = Buffer.concat([
      Buffer.alloc(16), // AAGUID: all zeroes for an un-attested platform credential
      (() => {
        const length = Buffer.alloc(2);
        length.writeUInt16BE(this.credentialId.length);
        return length;
      })(),
      this.credentialId,
      coseEc2PublicKey(this.publicKey),
    ]);
    const authData = this.authData(0, attestedCredential);
    const attestationObject = cborMap([
      [cborText("fmt"), cborText("none")],
      [cborText("attStmt"), cborMap([])],
      [cborText("authData"), cborBytes(authData)],
    ]);
    return {
      id: credentialIdB64,
      rawId: credentialIdB64,
      type: "public-key",
      response: {
        clientDataJSON: this.clientDataJSON("webauthn.create", challenge).toString("base64url"),
        attestationObject: attestationObject.toString("base64url"),
        transports: ["internal"],
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }

  authenticationResponse(challenge: string, counter = ++this.counter): AuthenticationResponseJSON {
    const credentialIdB64 = this.credentialId.toString("base64url");
    const clientDataJSON = this.clientDataJSON("webauthn.get", challenge);
    const authData = this.authData(counter);
    const signed = Buffer.concat([authData, createHash("sha256").update(clientDataJSON).digest()]);
    const signature = sign("sha256", signed, this.privateKey);
    return {
      id: credentialIdB64,
      rawId: credentialIdB64,
      type: "public-key",
      response: {
        clientDataJSON: clientDataJSON.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: signature.toString("base64url"),
        userHandle: Buffer.from(this.userId, "utf8").toString("base64url"),
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }
}
