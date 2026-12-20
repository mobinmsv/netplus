import { describe, expect, it } from "vitest";
import { buildCspDirectives } from "../../apps/api/src/lib/csp.js";

describe("IronRDP content security policy", () => {
  const directives = buildCspDirectives({
    PUBLIC_ORIGIN: "http://127.0.0.1:5173",
    secureCookies: false,
  });

  it("permits WASM and its inlined data: module without widening network sources", () => {
    expect(directives["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(directives["connect-src"]).toEqual([
      "'self'",
      "data:",
      "http://127.0.0.1:5173",
      "ws://127.0.0.1:5173",
    ]);
    expect(directives["connect-src"]).not.toContain("ws:");
  });

  it("adds upgrade-insecure-requests only for secure-cookie deployments", () => {
    expect(directives["upgrade-insecure-requests"]).toBeNull();
    const secure = buildCspDirectives({
      PUBLIC_ORIGIN: "https://portal.example",
      secureCookies: true,
    });
    expect(secure["connect-src"]).toContain("wss://portal.example");
    expect(secure["upgrade-insecure-requests"]).toEqual([]);
  });
});
