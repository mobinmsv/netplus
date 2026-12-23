import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import type {
  AgentToServer,
  RemoteAppSyncEntry,
  ServerToAgent,
  WindowsAccountActionPayload,
} from "@netplus/shared";
import { isObserverSocket, observerMayReceiveServerMessage } from "./session-observer.js";

/** Strip IPv4-mapped IPv6 prefixes; loopback/brackets are normalized for RDP dialing. */
export function normalizePeerAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  let value = address.trim();
  if (value.startsWith("::ffff:")) value = value.slice(7);
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  if (value === "::1") return "127.0.0.1";
  return value.length > 0 && value.length <= 64 ? value : null;
}

interface AgentConnection {
  hostId: string;
  orgId: string;
  socket: WebSocket;
  connectedAt: number;
  address: string | null;
}

interface HostRdpInfoWaiter {
  resolve: (message: Extract<AgentToServer, { type: "host.rdp.result" }>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  hostId: string;
}

interface HostRemoteAppSyncWaiter {
  resolve: (message: Extract<AgentToServer, { type: "host.remoteapp.sync.result" }>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  hostId: string;
}

interface HostWallpaperWaiter {
  resolve: (message: Extract<AgentToServer, { type: "host.wallpaper.result" }>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  hostId: string;
}

interface InventoryWaiter {
  resolve: (message: Extract<AgentToServer, { type: "inventory.result" }>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  hostId: string;
}

interface DiscoveryWaiter {
  resolve: (message: Extract<AgentToServer, { type: "host.discovery.result" }>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  hostId: string;
}

interface AccountsWaiter {
  resolve: (message: Extract<AgentToServer, { type: "host.accounts.result" }>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  hostId: string;
}

interface HostFoldersWaiter {
  resolve: (message: Extract<AgentToServer, { type: "host.folders.result" }>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  hostId: string;
}

/**
 * In-memory live connection registry. The database is the durable source of
 * truth; this hub only routes messages for currently connected agents and
 * browser session sockets. A multi-instance control plane needs a broker
 * (Redis/NATS) and sticky gateway routing; that is documented as a scale-out
 * boundary rather than silently assumed.
 */
export class AgentHub {
  private readonly agents = new Map<string, AgentConnection>();
  private readonly sessionClients = new Map<string, Set<WebSocket>>();
  private readonly sessionHosts = new Map<string, string>();
  private readonly inventoryWaiters = new Map<string, InventoryWaiter>();
  private readonly discoveryWaiters = new Map<string, DiscoveryWaiter>();
  private readonly accountsWaiters = new Map<string, AccountsWaiter>();
  private readonly rdpInfoWaiters = new Map<string, HostRdpInfoWaiter>();
  private readonly remoteAppSyncWaiters = new Map<string, HostRemoteAppSyncWaiter>();
  private readonly wallpaperWaiters = new Map<string, HostWallpaperWaiter>();
  private readonly foldersWaiters = new Map<string, HostFoldersWaiter>();
  /** Frame delivery counters per session, consumed by the adaptive ladder. */
  private readonly deliveryStats = new Map<string, { sent: number; dropped: number }>();
  private readonly nonceCache = new Map<string, number>();

  register(hostId: string, orgId: string, socket: WebSocket, address?: string | null): void {
    const existing = this.agents.get(hostId);
    if (existing && existing.socket !== socket) {
      try {
        existing.socket.close(4001, "replaced by a newer agent connection");
      } catch {
        /* ignore */
      }
    }
    const normalized = normalizePeerAddress(address);
    this.agents.set(hostId, { hostId, orgId, socket, connectedAt: Date.now(), address: normalized });
  }

  getPeerAddress(hostId: string): string | null {
    return this.agents.get(hostId)?.address ?? null;
  }

  unregister(hostId: string, socket?: WebSocket): void {
    const existing = this.agents.get(hostId);
    if (!existing) return;
    if (socket && existing.socket !== socket) return;
    this.agents.delete(hostId);
    for (const [requestId, waiter] of this.discoveryWaiters) {
      if (waiter.hostId !== hostId) continue;
      clearTimeout(waiter.timer);
      this.discoveryWaiters.delete(requestId);
      waiter.reject(new Error("Host is offline"));
    }
    for (const [requestId, waiter] of this.accountsWaiters) {
      if (waiter.hostId !== hostId) continue;
      clearTimeout(waiter.timer);
      this.accountsWaiters.delete(requestId);
      waiter.reject(new Error("Host is offline"));
    }
    for (const waiters of [this.rdpInfoWaiters, this.remoteAppSyncWaiters, this.wallpaperWaiters]) {
      for (const [requestId, waiter] of waiters) {
        if (waiter.hostId !== hostId) continue;
        clearTimeout(waiter.timer);
        waiters.delete(requestId);
        waiter.reject(new Error("Host is offline"));
      }
    }
    // Only notify sessions that actually run on the disconnected host. A
    // global notification falsely marks unrelated sessions as disconnected.
    for (const [sessionId, clients] of this.sessionClients) {
      if (this.sessionHosts.get(sessionId) !== hostId) continue;
      for (const client of clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({ type: "status", status: "disconnected", reason: "host_disconnected" }));
        }
      }
      if (clients.size === 0) {
        this.sessionClients.delete(sessionId);
        this.sessionHosts.delete(sessionId);
      }
    }
  }

  isOnline(hostId: string): boolean {
    return this.agents.get(hostId)?.socket.readyState === WebSocket.OPEN;
  }

  onlineHostIds(): string[] {
    return [...this.agents.keys()];
  }

  sendToAgent(hostId: string, message: ServerToAgent): boolean {
    const connection = this.agents.get(hostId);
    if (!connection || connection.socket.readyState !== WebSocket.OPEN) return false;
    connection.socket.send(JSON.stringify(message));
    return true;
  }

  attachSessionClient(sessionId: string, hostId: string, socket: WebSocket): void {
    this.sessionHosts.set(sessionId, hostId);
    let set = this.sessionClients.get(sessionId);
    if (!set) {
      set = new Set();
      this.sessionClients.set(sessionId, set);
    }
    set.add(socket);
  }

  /** Returns how many browser clients remain attached to the session. */
  detachSessionClient(sessionId: string, socket: WebSocket): number {
    const set = this.sessionClients.get(sessionId);
    if (!set) return 0;
    set.delete(socket);
    if (set.size === 0) {
      this.sessionClients.delete(sessionId);
      this.sessionHosts.delete(sessionId);
      this.deliveryStats.delete(sessionId);
    }
    return set.size;
  }

  sendToSessionClients(sessionId: string, message: unknown): void {
    const data = typeof message === "string" ? message : JSON.stringify(message);
    const type = typeof message === "object" && message !== null ? (message as { type?: unknown }).type : undefined;
    for (const client of this.sessionClients.get(sessionId) ?? []) {
      if (client.readyState !== WebSocket.OPEN) continue;
      // Read-only observers never see clipboard payloads or owner-only notices.
      if (isObserverSocket(client) && !observerMayReceiveServerMessage(type)) continue;
      client.send(data);
    }
  }

  /** Owner-facing messages (observer notices) must never reach an observer. */
  sendToSessionOwners(sessionId: string, message: unknown): number {
    const data = typeof message === "string" ? message : JSON.stringify(message);
    let delivered = 0;
    for (const client of this.sessionClients.get(sessionId) ?? []) {
      if (client.readyState !== WebSocket.OPEN || isObserverSocket(client)) continue;
      client.send(data);
      delivered++;
    }
    return delivered;
  }

  sendBinaryToSessionClients(sessionId: string, data: Uint8Array): void {
    const stats = this.deliveryStats.get(sessionId) ?? { sent: 0, dropped: 0 };
    for (const client of this.sessionClients.get(sessionId) ?? []) {
      if (client.readyState !== WebSocket.OPEN) continue;
      // A slow client must lose frames, not accumulate latency. ws queues
      // everything sent here; past this backlog the next frame is stale anyway.
      if (client.bufferedAmount > 512 * 1024) {
        // An observer's queue must not drag the owner's adaptive quality down.
        if (!isObserverSocket(client)) stats.dropped++;
        continue;
      }
      client.send(data, { binary: true });
      if (!isObserverSocket(client)) stats.sent++;
    }
    this.deliveryStats.set(sessionId, stats);
  }

  /** Owner-only binary media (webcam/audio): observers must never receive it. */
  sendBinaryToSessionOwners(sessionId: string, data: Uint8Array): number {
    let delivered = 0;
    for (const client of this.sessionClients.get(sessionId) ?? []) {
      if (client.readyState !== WebSocket.OPEN || isObserverSocket(client)) continue;
      if (client.bufferedAmount > 512 * 1024) continue;
      client.send(data, { binary: true });
      delivered++;
    }
    return delivered;
  }

  /**
   * Per-session frame delivery counters since the last call. The control plane
   * uses this as the congestion signal; the map is bounded by session count and
   * cleared when the session's clients all detach.
   */
  takeSessionDeliveryStats(sessionId: string): { sent: number; dropped: number } {
    const stats = this.deliveryStats.get(sessionId) ?? { sent: 0, dropped: 0 };
    this.deliveryStats.delete(sessionId);
    return stats;
  }

  closeSessionClients(sessionId: string, code = 4000, reason = "session_ended"): void {
    const set = this.sessionClients.get(sessionId);
    if (!set) return;
    for (const client of set) {
      try {
        client.close(code, reason);
      } catch {
        /* ignore */
      }
    }
    this.sessionClients.delete(sessionId);
    this.sessionHosts.delete(sessionId);
  }

  sessionClientCount(sessionId: string): number {
    return this.sessionClients.get(sessionId)?.size ?? 0;
  }

  /** Connected owners only; observers must not keep an unattended session alive. */
  ownerClientCount(sessionId: string): number {
    let count = 0;
    for (const client of this.sessionClients.get(sessionId) ?? []) if (!isObserverSocket(client)) count++;
    return count;
  }

  requestInventory(hostId: string, timeoutMs = 15_000): Promise<Extract<AgentToServer, { type: "inventory.result" }>> {
    if (!this.isOnline(hostId)) return Promise.reject(new Error("Host is offline"));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.inventoryWaiters.delete(requestId);
        reject(new Error("Inventory scan timed out"));
      }, timeoutMs);
      this.inventoryWaiters.set(requestId, { resolve, reject, timer, hostId });
      const sent = this.sendToAgent(hostId, { type: "inventory.request", requestId });
      if (!sent) {
        clearTimeout(timer);
        this.inventoryWaiters.delete(requestId);
        reject(new Error("Host is offline"));
      }
    });
  }

  resolveInventory(hostId: string, message: Extract<AgentToServer, { type: "inventory.result" }>): void {
    const waiter = this.inventoryWaiters.get(message.requestId);
    if (!waiter || waiter.hostId !== hostId) return;
    clearTimeout(waiter.timer);
    this.inventoryWaiters.delete(message.requestId);
    waiter.resolve(message);
  }

  /**
   * Live user/session/capability discovery. The agent collects read-only facts
   * and the server awaits a correlated result; a timeout never leaves a waiter.
   */
  requestDiscovery(
    hostId: string,
    options: { includeUsers: boolean },
    timeoutMs = 30_000,
  ): Promise<Extract<AgentToServer, { type: "host.discovery.result" }>> {
    if (!this.isOnline(hostId)) return Promise.reject(new Error("Host is offline"));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.discoveryWaiters.delete(requestId);
        reject(new Error("Host discovery timed out"));
      }, timeoutMs);
      this.discoveryWaiters.set(requestId, { resolve, reject, timer, hostId });
      const sent = this.sendToAgent(hostId, {
        type: "host.discovery.request",
        requestId,
        includeUsers: options.includeUsers,
      });
      if (!sent) {
        clearTimeout(timer);
        this.discoveryWaiters.delete(requestId);
        reject(new Error("Host is offline"));
      }
    });
  }

  resolveDiscovery(hostId: string, message: Extract<AgentToServer, { type: "host.discovery.result" }>): void {
    const waiter = this.discoveryWaiters.get(message.requestId);
    if (!waiter || waiter.hostId !== hostId) return;
    clearTimeout(waiter.timer);
    this.discoveryWaiters.delete(message.requestId);
    waiter.resolve(message);
  }

  /**
   * Local Windows account management. The request payload carries a password
   * on create; it is routed straight to the agent and never stored or logged.
   */
  requestWindowsAccounts(
    hostId: string,
    request: WindowsAccountActionPayload,
    timeoutMs = 30_000,
  ): Promise<Extract<AgentToServer, { type: "host.accounts.result" }>> {
    if (!this.isOnline(hostId)) return Promise.reject(new Error("Host is offline"));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.accountsWaiters.delete(requestId);
        reject(new Error("Windows account request timed out"));
      }, timeoutMs);
      this.accountsWaiters.set(requestId, { resolve, reject, timer, hostId });
      const sent = this.sendToAgent(hostId, {
        type: "host.accounts.request",
        requestId,
        ...request,
      } as ServerToAgent);
      if (!sent) {
        clearTimeout(timer);
        this.accountsWaiters.delete(requestId);
        reject(new Error("Host is offline"));
      }
    });
  }

  resolveWindowsAccounts(hostId: string, message: Extract<AgentToServer, { type: "host.accounts.result" }>): void {
    const waiter = this.accountsWaiters.get(message.requestId);
    if (!waiter || waiter.hostId !== hostId) return;
    clearTimeout(waiter.timer);
    this.accountsWaiters.delete(message.requestId);
    waiter.resolve(message);
  }

  requestHostRdpInfo(
    hostId: string,
    timeoutMs = 15_000,
  ): Promise<Extract<AgentToServer, { type: "host.rdp.result" }>> {
    if (!this.isOnline(hostId)) return Promise.reject(new Error("Host is offline"));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.rdpInfoWaiters.delete(requestId);
        reject(new Error("Host RDP report timed out"));
      }, timeoutMs);
      this.rdpInfoWaiters.set(requestId, { resolve, reject, timer, hostId });
      if (!this.sendToAgent(hostId, { type: "host.rdp.request", requestId })) {
        clearTimeout(timer);
        this.rdpInfoWaiters.delete(requestId);
        reject(new Error("Host is offline"));
      }
    });
  }

  resolveHostRdpInfo(hostId: string, message: Extract<AgentToServer, { type: "host.rdp.result" }>): void {
    const waiter = this.rdpInfoWaiters.get(message.requestId);
    if (!waiter || waiter.hostId !== hostId) return;
    clearTimeout(waiter.timer);
    this.rdpInfoWaiters.delete(message.requestId);
    waiter.resolve(message);
  }

  requestHostFolders(
    hostId: string,
    path: string | undefined,
    timeoutMs = 12_000,
  ): Promise<Extract<AgentToServer, { type: "host.folders.result" }>> {
    if (!this.isOnline(hostId)) return Promise.reject(new Error("Host is offline"));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.foldersWaiters.delete(requestId);
        reject(new Error("Host folder listing timed out"));
      }, timeoutMs);
      this.foldersWaiters.set(requestId, { resolve, reject, timer, hostId });
      const sent = this.sendToAgent(hostId, {
        type: "host.folders.request",
        requestId,
        ...(path ? { path } : {}),
      });
      if (!sent) {
        clearTimeout(timer);
        this.foldersWaiters.delete(requestId);
        reject(new Error("Host is offline"));
      }
    });
  }

  resolveHostFolders(hostId: string, message: Extract<AgentToServer, { type: "host.folders.result" }>): void {
    const waiter = this.foldersWaiters.get(message.requestId);
    if (!waiter || waiter.hostId !== hostId) return;
    clearTimeout(waiter.timer);
    this.foldersWaiters.delete(message.requestId);
    waiter.resolve(message);
  }

  requestRemoteAppSync(
    hostId: string,
    entries: RemoteAppSyncEntry[],
    timeoutMs = 25_000,
  ): Promise<Extract<AgentToServer, { type: "host.remoteapp.sync.result" }>> {
    if (!this.isOnline(hostId)) return Promise.reject(new Error("Host is offline"));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.remoteAppSyncWaiters.delete(requestId);
        reject(new Error("Host RemoteApp sync timed out"));
      }, timeoutMs);
      this.remoteAppSyncWaiters.set(requestId, { resolve, reject, timer, hostId });
      if (!this.sendToAgent(hostId, { type: "host.remoteapp.sync", requestId, entries })) {
        clearTimeout(timer);
        this.remoteAppSyncWaiters.delete(requestId);
        reject(new Error("Host is offline"));
      }
    });
  }

  resolveRemoteAppSync(
    hostId: string,
    message: Extract<AgentToServer, { type: "host.remoteapp.sync.result" }>,
  ): void {
    const waiter = this.remoteAppSyncWaiters.get(message.requestId);
    if (!waiter || waiter.hostId !== hostId) return;
    clearTimeout(waiter.timer);
    this.remoteAppSyncWaiters.delete(message.requestId);
    waiter.resolve(message);
  }

  requestHostWallpaper(
    hostId: string,
    input: { sid: string; username: string },
    timeoutMs = 20_000,
  ): Promise<Extract<AgentToServer, { type: "host.wallpaper.result" }>> {
    if (!this.isOnline(hostId)) return Promise.reject(new Error("Host is offline"));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.wallpaperWaiters.delete(requestId);
        reject(new Error("Host wallpaper read timed out"));
      }, timeoutMs);
      this.wallpaperWaiters.set(requestId, { resolve, reject, timer, hostId });
      if (!this.sendToAgent(hostId, { type: "host.wallpaper.request", requestId, ...input })) {
        clearTimeout(timer);
        this.wallpaperWaiters.delete(requestId);
        reject(new Error("Host is offline"));
      }
    });
  }

  resolveHostWallpaper(
    hostId: string,
    message: Extract<AgentToServer, { type: "host.wallpaper.result" }>,
  ): void {
    const waiter = this.wallpaperWaiters.get(message.requestId);
    if (!waiter || waiter.hostId !== hostId) return;
    clearTimeout(waiter.timer);
    this.wallpaperWaiters.delete(message.requestId);
    waiter.resolve(message);
  }

  /** Signed agent handshakes carry a nonce; reject re-use within the clock window. */
  useNonce(hostId: string, nonce: string): boolean {
    const key = `${hostId}:${nonce}`;
    const now = Date.now();
    for (const [k, exp] of this.nonceCache) if (exp < now) this.nonceCache.delete(k);
    if (this.nonceCache.has(key)) return false;
    this.nonceCache.set(key, now + 180_000);
    return true;
  }

  shutdown(): void {
    for (const { socket } of this.agents.values()) {
      try {
        socket.close(1001, "server shutting down");
      } catch {
        /* ignore */
      }
    }
    this.agents.clear();
    for (const clients of this.sessionClients.values()) {
      for (const client of clients) {
        try {
          client.close(1001, "server shutting down");
        } catch {
          /* ignore */
        }
      }
    }
    this.sessionClients.clear();
    for (const waiter of this.inventoryWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Server shutting down"));
    }
    this.inventoryWaiters.clear();
    for (const waiter of this.discoveryWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Server shutting down"));
    }
    this.discoveryWaiters.clear();
    for (const waiter of this.accountsWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Server shutting down"));
    }
    this.accountsWaiters.clear();
  }
}
