import { expect } from "vitest";

export interface ApiResult<T = unknown> {
  status: number;
  data: T;
  headers: Headers;
}

export class TestClient {
  cookie = "";
  csrfCookie = "";
  /** Last password used by login(); test-only convenience for step-up. */
  lastPassword = "";
  csrf = "";
  webauthnCookie = "";
  oidcCookie = "";
  deviceCookie = "";

  constructor(public readonly baseUrl: string) {}

  private absorb(headers: Headers): void {
    for (const raw of headers.getSetCookie?.() ?? []) {
      const [pair] = raw.split(";");
      const [name, ...rest] = (pair ?? "").split("=");
      const value = rest.join("=");
      if (name === "np_session") this.cookie = `np_session=${value}`;
      if (name === "np_csrf") {
        this.csrf = value ?? "";
        this.csrfCookie = `np_csrf=${value}`;
      }
      if (name === "np_wa_binding") {
        this.webauthnCookie = value ? `np_wa_binding=${value}` : "";
      }
      if (name === "np_oidc_binding") {
        this.oidcCookie = value ? `np_oidc_binding=${value}` : "";
      }
      if (name === "np_device") {
        this.deviceCookie = value ? `np_device=${value}` : "";
      }
    }
  }

  async request<T = unknown>(
    path: string,
    options: { method?: string; body?: unknown; csrf?: boolean; headers?: Record<string, string> } = {},
  ): Promise<ApiResult<T>> {
    const method = options.method ?? "GET";
    const headers: Record<string, string> = { accept: "application/json", ...(options.headers ?? {}) };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    const cookieHeader = [this.cookie, this.csrfCookie, this.webauthnCookie, this.oidcCookie, this.deviceCookie]
      .filter(Boolean)
      .join("; ");
    if (cookieHeader) headers.cookie = cookieHeader;
    if (this.csrf && options.csrf !== false && !["GET", "HEAD"].includes(method)) headers["x-csrf-token"] = this.csrf;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    this.absorb(response.headers);
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: response.status, data: data as T, headers: response.headers };
  }

  async get<T = unknown>(path: string): Promise<ApiResult<T>> {
    return this.request<T>(path);
  }

  async post<T = unknown>(path: string, body: unknown, csrf = true): Promise<ApiResult<T>> {
    return this.request<T>(path, { method: "POST", body, csrf });
  }

  /** Raw application/octet-stream request (file upload). */
  async postRaw<T = unknown>(
    path: string,
    body: Uint8Array,
    headers: Record<string, string> = {},
  ): Promise<ApiResult<T>> {
    const requestHeaders: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/octet-stream",
      ...headers,
    };
    const cookieHeader = [this.cookie, this.csrfCookie].filter(Boolean).join("; ");
    if (cookieHeader) requestHeaders.cookie = cookieHeader;
    if (this.csrf) requestHeaders["x-csrf-token"] = this.csrf;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: requestHeaders,
      body: Buffer.from(body) as unknown as BodyInit,
    });
    this.absorb(response.headers);
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: response.status, data: data as T, headers: response.headers };
  }

  /** Raw application/octet-stream PUT (resumable upload chunk). */
  async putRaw<T = unknown>(
    path: string,
    body: Uint8Array,
    headers: Record<string, string> = {},
  ): Promise<ApiResult<T>> {
    const requestHeaders: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/octet-stream",
      ...headers,
    };
    const cookieHeader = [this.cookie, this.csrfCookie].filter(Boolean).join("; ");
    if (cookieHeader) requestHeaders.cookie = cookieHeader;
    if (this.csrf) requestHeaders["x-csrf-token"] = this.csrf;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: "PUT",
      headers: requestHeaders,
      body: Buffer.from(body) as unknown as BodyInit,
    });
    this.absorb(response.headers);
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: response.status, data: data as T, headers: response.headers };
  }

  /** Fetches binary content without JSON-decoding it. */
  async getBytes(path: string): Promise<{ status: number; bytes: Buffer; headers: Headers }> {
    const cookieHeader = [this.cookie, this.csrfCookie].filter(Boolean).join("; ");
    const response = await fetch(`${this.baseUrl}${path}`, {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
    });
    this.absorb(response.headers);
    return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()), headers: response.headers };
  }

  async patch<T = unknown>(path: string, body: unknown, csrf = true): Promise<ApiResult<T>> {
    return this.request<T>(path, { method: "PATCH", body, csrf });
  }

  async put<T = unknown>(path: string, body: unknown, csrf = true): Promise<ApiResult<T>> {
    return this.request<T>(path, { method: "PUT", body, csrf });
  }

  async delete<T = unknown>(path: string): Promise<ApiResult<T>> {
    return this.request<T>(path, { method: "DELETE" });
  }

  async login(
    identifier: string,
    password: string,
    extras: Record<string, unknown> = {},
    headers: Record<string, string> = {},
  ): Promise<ApiResult> {
    this.lastPassword = password;
    const normalized = identifier.includes("@") ? identifier.split("@")[0]! : identifier;
    return this.request("/api/v1/auth/login", {
      method: "POST",
      body: { identifier: normalized, password, ...extras },
      headers,
    });
  }

  /** Complete the F-020 fresh step-up using the last login password. */
  async stepUp(password = this.lastPassword, totp?: string): Promise<ApiResult> {
    return this.post("/api/v1/auth/reauth", { password, ...(totp ? { totp } : {}) });
  }

  /** Cookie jar with no session, only the np_device cookie (assert flow). */
  deviceOnly(): TestClient {
    const client = new TestClient(this.baseUrl);
    client.deviceCookie = this.deviceCookie;
    return client;
  }

  expectOk(result: ApiResult): void {
    expect(result.status, JSON.stringify(result.data)).toBeGreaterThanOrEqual(200);
    expect(result.status, JSON.stringify(result.data)).toBeLessThan(300);
  }
}
