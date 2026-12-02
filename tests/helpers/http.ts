import { expect } from "vitest";

export interface ApiResult<T = unknown> {
  status: number;
  data: T;
  headers: Headers;
}

export class TestClient {
  cookie = "";
  csrfCookie = "";
  csrf = "";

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
    }
  }

  async request<T = unknown>(
    path: string,
    options: { method?: string; body?: unknown; csrf?: boolean; headers?: Record<string, string> } = {},
  ): Promise<ApiResult<T>> {
    const method = options.method ?? "GET";
    const headers: Record<string, string> = { accept: "application/json", ...(options.headers ?? {}) };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (this.cookie) headers.cookie = [this.cookie, this.csrfCookie].filter(Boolean).join("; ");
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

  async patch<T = unknown>(path: string, body: unknown, csrf = true): Promise<ApiResult<T>> {
    return this.request<T>(path, { method: "PATCH", body, csrf });
  }

  async put<T = unknown>(path: string, body: unknown, csrf = true): Promise<ApiResult<T>> {
    return this.request<T>(path, { method: "PUT", body, csrf });
  }

  async delete<T = unknown>(path: string): Promise<ApiResult<T>> {
    return this.request<T>(path, { method: "DELETE" });
  }

  async login(identifier: string, password: string, extras: Record<string, string> = {}): Promise<ApiResult> {
    return this.post("/api/v1/auth/login", { identifier, password, ...extras });
  }

  expectOk(result: ApiResult): void {
    expect(result.status, JSON.stringify(result.data)).toBeGreaterThanOrEqual(200);
    expect(result.status, JSON.stringify(result.data)).toBeLessThan(300);
  }
}
