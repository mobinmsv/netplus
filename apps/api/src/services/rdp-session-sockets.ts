/**
 * Active RDCleanPath relay sockets keyed by session id.
 *
 * RDP sessions are terminated by admin/user actions, membership changes,
 * password resets and the session sweeper. Those paths update the `sessions`
 * row and call `terminateSession`; closing the matching relay closes the
 * browser WebSocket and releases the gateway connection slot.
 */
type RdpSocketCloser = (reason: string) => void;

const sockets = new Map<string, Set<RdpSocketCloser>>();

export function registerRdpSessionSocket(sessionId: string, closer: RdpSocketCloser): () => void {
  let set = sockets.get(sessionId);
  if (!set) {
    set = new Set();
    sockets.set(sessionId, set);
  }
  set.add(closer);
  return () => {
    const current = sockets.get(sessionId);
    if (!current) return;
    current.delete(closer);
    if (current.size === 0) sockets.delete(sessionId);
  };
}

export function closeRdpSessionSockets(sessionId: string, reason: string): number {
  const set = sockets.get(sessionId);
  if (!set) return 0;
  let closed = 0;
  for (const closer of [...set]) {
    try {
      closer(reason);
      closed++;
    } catch {
      /* socket already closing */
    }
  }
  return closed;
}

export function activeRdpSessionSocketCount(): number {
  let count = 0;
  for (const set of sockets.values()) count += set.size;
  return count;
}
