export interface CspConfig {
  readonly PUBLIC_ORIGIN: string;
  readonly secureCookies: boolean;
}

export function buildCspDirectives(config: CspConfig) {
  return {
    "default-src": ["'self'"],
    // IronRDP compiles its inlined WebAssembly client in the browser.
    "script-src": ["'self'", "'wasm-unsafe-eval'"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'", "data:"],
    // Only the portal origin may be contacted. A bare ws:/wss: source
    // would let injected script exfiltrate data to any WebSocket host.
    // `data:` lets the IronRDP package fetch its inlined WASM module.
    "connect-src": ["'self'", "data:", config.PUBLIC_ORIGIN, config.PUBLIC_ORIGIN.replace(/^http/, "ws")],
    "object-src": ["'none'"],
    "frame-ancestors": ["'none'"],
    "base-uri": ["'self'"],
    // `upgrade-insecure-requests` is correct behind HTTPS but breaks every
    // asset on a plain-HTTP LAN install by rewriting it to https://.
    "upgrade-insecure-requests": config.secureCookies ? [] : null,
  };
}
