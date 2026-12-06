import type WebSocket from "ws";
import type { RawData } from "ws";
import type { ServerToClient } from "@netplus/shared";

/** Next JSON server message matching `predicate`. */
export function waitForMessage(
  socket: WebSocket,
  predicate: (message: ServerToClient) => boolean,
  timeoutMs = 8000,
): Promise<ServerToClient> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error(`message not received within ${timeoutMs}ms`));
    }, timeoutMs);
    const onMessage = (data: RawData, isBinary: boolean): void => {
      if (isBinary) return;
      let message: ServerToClient;
      try {
        message = JSON.parse(data.toString()) as ServerToClient;
      } catch {
        return;
      }
      if (!predicate(message)) return;
      clearTimeout(timer);
      socket.off("message", onMessage);
      resolve(message);
    };
    socket.on("message", onMessage);
  });
}

/** Next binary frame from the agent, relayed through the session socket. */
export function waitForBinary(socket: WebSocket, timeoutMs = 8000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error(`binary frame not received within ${timeoutMs}ms`));
    }, timeoutMs);
    const onMessage = (data: RawData, isBinary: boolean): void => {
      if (!isBinary) return;
      clearTimeout(timer);
      socket.off("message", onMessage);
      resolve(Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data));
    };
    socket.on("message", onMessage);
  });
}

export function waitForClose(socket: WebSocket, timeoutMs = 8000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`socket did not close within ${timeoutMs}ms`)), timeoutMs);
    socket.once("close", (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString() });
    });
  });
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
