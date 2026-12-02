import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";

/**
 * Minimal, real OIDC provider for integration tests.
 *
 * It implements discovery, JWKS, authorization (code issue), token exchange
 * with client authentication and PKCE verification, and RS256 ID-token
 * signing. It deliberately issues recognizable token strings so tests can
 * prove they never reach responses, audit rows or the database.
 */

export interface MockOidcClaims {
  sub: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  preferred_username?: string;
}

export interface MockIdTokenOverride {
  issuer?: string;
  audience?: string | string[];
  nonce?: string;
  exp?: number;
  /** Sign with a different RSA key (same `kid`) to exercise signature rejection. */
  signWith?: CryptoKey;
  kid?: string;
}

interface AuthorizationCode {
  challenge: string;
  nonce: string;
  redirectUri: string;
  used: boolean;
}

function base64urlSha256(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const encoded = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(encoded),
  });
  res.end(encoded);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

export class MockOidcProvider {
  private server: Server | null = null;
  private privateKey!: CryptoKey;
  private publicJwk!: Record<string, unknown>;
  private kid = "";
  private readonly codes = new Map<string, AuthorizationCode>();
  readonly authorizationRequests: URLSearchParams[] = [];
  readonly tokenRequests: URLSearchParams[] = [];
  claims: MockOidcClaims = {
    sub: "mock-subject",
    email: "sso.user@test.local",
    email_verified: true,
    name: "SSO Test User",
    preferred_username: "sso.user",
  };
  override: MockIdTokenOverride | null = null;
  lastAccessToken: string | null = null;
  lastIdToken: string | null = null;
  accessTokenMarker = "SECRET_ACCESS_TOKEN_DO_NOT_LEAK";

  constructor(
    readonly clientId: string,
    readonly clientSecret: string | null,
  ) {}

  get issuer(): string {
    const address = this.server?.address();
    if (!address || typeof address === "string") throw new Error("Mock OIDC provider is not listening");
    return `http://127.0.0.1:${address.port}`;
  }

  async start(): Promise<this> {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    this.privateKey = privateKey;
    this.kid = `mock-${randomUUID()}`;
    const jwk = await exportJWK(publicKey);
    this.publicJwk = { ...jwk, kid: this.kid, alg: "RS256", use: "sig" };
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch((error) => {
        if (!res.headersSent) json(res, 500, { error: "mock_provider_error", message: (error as Error).message });
        else res.destroy();
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    return this;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** Uses the app-created authorization URL once and returns the callback URL. */
  async authorize(authorizationUrl: string | URL): Promise<URL> {
    const response = await fetch(authorizationUrl, { redirect: "manual" });
    const location = response.headers.get("location");
    if (response.status !== 302 || !location) {
      throw new Error(`Mock authorize failed: HTTP ${response.status} ${await response.text()}`);
    }
    return new URL(location);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/.well-known/openid-configuration") {
      return json(res, 200, {
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        jwks_uri: `${this.issuer}/jwks`,
        userinfo_endpoint: `${this.issuer}/userinfo`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        scopes_supported: ["openid", "email", "profile"],
        token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
        code_challenge_methods_supported: ["S256"],
        claims_supported: ["sub", "iss", "aud", "exp", "iat", "nonce", "email", "email_verified", "name", "preferred_username"],
      });
    }
    if (req.method === "GET" && url.pathname === "/jwks") {
      return json(res, 200, { keys: [this.publicJwk] });
    }
    if (req.method === "GET" && url.pathname === "/authorize") {
      return this.authorizeRequest(url, res);
    }
    if (req.method === "POST" && url.pathname === "/token") {
      return this.tokenRequest(req, res);
    }
    if (req.method === "GET" && url.pathname === "/userinfo") {
      return json(res, 200, { sub: this.claims.sub, email: this.claims.email, email_verified: this.claims.email_verified });
    }
    return json(res, 404, { error: "not_found" });
  }

  private authorizeRequest(url: URL, res: ServerResponse): void {
    const params = url.searchParams;
    this.authorizationRequests.push(params);
    const redirectUri = params.get("redirect_uri") ?? "";
    const state = params.get("state") ?? "";
    const nonce = params.get("nonce") ?? "";
    const challenge = params.get("code_challenge") ?? "";
    if (
      params.get("response_type") !== "code" ||
      params.get("client_id") !== this.clientId ||
      params.get("code_challenge_method") !== "S256" ||
      !redirectUri ||
      !state ||
      !nonce ||
      !challenge
    ) {
      json(res, 400, { error: "invalid_request" });
      return;
    }
    const code = randomUUID();
    this.codes.set(code, { challenge, nonce, redirectUri, used: false });
    const location = new URL(redirectUri);
    location.searchParams.set("code", code);
    location.searchParams.set("state", state);
    res.writeHead(302, { location: location.toString(), "cache-control": "no-store" });
    res.end();
  }

  private async tokenRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = new URLSearchParams(await readBody(req));
    this.tokenRequests.push(body);
    const code = body.get("code") ?? "";
    const entry = this.codes.get(code);
    if (!entry || entry.used) {
      return json(res, 400, { error: "invalid_grant" });
    }
    if (body.get("grant_type") !== "authorization_code" || body.get("client_id") !== this.clientId) {
      return json(res, 400, { error: "invalid_client" });
    }
    if (this.clientSecret !== null && body.get("client_secret") !== this.clientSecret) {
      return json(res, 401, { error: "invalid_client" });
    }
    if (body.get("redirect_uri") !== entry.redirectUri) {
      return json(res, 400, { error: "invalid_grant" });
    }
    const verifier = body.get("code_verifier") ?? "";
    if (!verifier || base64urlSha256(verifier) !== entry.challenge) {
      return json(res, 400, { error: "invalid_grant" });
    }
    entry.used = true;

    const claims = this.claims;
    const override = this.override ?? {};
    const now = Math.floor(Date.now() / 1000);
    const payload: Record<string, unknown> = {
      iss: override.issuer ?? this.issuer,
      sub: claims.sub,
      aud: override.audience ?? this.clientId,
      exp: override.exp ?? now + 300,
      iat: now,
      nonce: override.nonce ?? entry.nonce,
    };
    if (claims.email !== undefined) payload.email = claims.email;
    if (claims.email_verified !== undefined) payload.email_verified = claims.email_verified;
    if (claims.name !== undefined) payload.name = claims.name;
    if (claims.preferred_username !== undefined) payload.preferred_username = claims.preferred_username;

    const idToken = await new SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: override.kid ?? this.kid, typ: "JWT" })
      .sign(override.signWith ?? this.privateKey);
    const accessToken = `${this.accessTokenMarker}_${randomUUID()}`;
    this.lastIdToken = idToken;
    this.lastAccessToken = accessToken;
    return json(res, 200, {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 300,
      id_token: idToken,
    });
  }
}

/** Generates an RSA key usable to sign a forged ID token with the same kid. */
export async function generateForgedSigningKey(): Promise<CryptoKey> {
  const { privateKey } = await generateKeyPair("RS256");
  return privateKey;
}
