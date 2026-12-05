/**
 * Loader for the vendored Apache Guacamole 1.6.0 client.
 *
 * The upstream distribution is a browser global (`window.Guacamole`) rather
 * than an ES module. `guacamole-common.js?url` makes Vite emit the bundle as a
 * same-origin asset; injecting a script keeps the vendored code byte-identical
 * to the provenance record instead of rewriting it into an ESM shim.
 *
 * No CDN, no eval, no remote import. The page must not draw its own pixels;
 * only `client.getDisplay().getElement()` is rendered.
 */
import bundleUrl from "./guacamole-common.js?url";

export interface GuacamoleStatus {
  readonly code?: number;
  readonly message?: string;
}

export interface GuacamoleMouseState {
  readonly x: number;
  readonly y: number;
  readonly left: boolean;
  readonly middle: boolean;
  readonly right: boolean;
  readonly up: boolean;
  readonly down: boolean;
}

export interface GuacamoleDisplay {
  getElement(): HTMLElement;
  getWidth(): number;
  getHeight(): number;
  scale(scale: number): void;
  onresize?: (width: number, height: number) => void;
}

export interface GuacamoleMouse {
  currentState: GuacamoleMouseState;
  onmousedown?: (state: GuacamoleMouseState) => void;
  onmouseup?: (state: GuacamoleMouseState) => void;
  onmousemove?: (state: GuacamoleMouseState) => void;
}

export interface GuacamoleKeyboard {
  onkeydown?: (keysym: number) => boolean | void;
  onkeyup?: (keysym: number) => boolean | void;
}

export interface GuacamoleTunnel {
  connect(data?: string): void;
  disconnect(): void;
}

export interface GuacamoleClient {
  connect(data?: string): void;
  disconnect(): void;
  getDisplay(): GuacamoleDisplay;
  sendMouseState(state: GuacamoleMouseState): void;
  sendKeyEvent(pressed: 0 | 1, keysym: number): void;
  sendSize(width: number, height: number): void;
  onerror?: (status: GuacamoleStatus) => void;
  onstatechange?: (state: number) => void;
}

export interface GuacamoleClientConstructor {
  new (tunnel: GuacamoleTunnel): GuacamoleClient;
  State: {
    readonly IDLE: number;
    readonly CONNECTING: number;
    readonly WAITING: number;
    readonly CONNECTED: number;
    readonly DISCONNECTING: number;
    readonly DISCONNECTED: number;
  };
}

export interface GuacamoleNamespace {
  readonly Client: GuacamoleClientConstructor;
  readonly WebSocketTunnel: new (url: string) => GuacamoleTunnel;
  readonly Keyboard: new (element: Document | Element) => GuacamoleKeyboard;
  readonly Mouse: new (element: Element) => GuacamoleMouse;
}

declare global {
  interface Window {
    Guacamole?: GuacamoleNamespace;
  }
}

let pending: Promise<GuacamoleNamespace> | null = null;

export function loadGuacamole(): Promise<GuacamoleNamespace> {
  if (window.Guacamole) return Promise.resolve(window.Guacamole);
  if (pending) return pending;
  pending = new Promise<GuacamoleNamespace>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = bundleUrl;
    script.async = true;
    script.dataset.netplusGuacamole = "1";
    script.onload = () => {
      if (window.Guacamole) resolve(window.Guacamole);
      else
        reject(
          new Error(
            "Guacamole namespace was not defined by the vendored bundle",
          ),
        );
    };
    script.onerror = () => {
      reject(new Error("Failed to load the vendored Guacamole client"));
    };
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}
