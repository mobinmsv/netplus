export interface HostCandidate {
  id: string;
  status: "online" | "offline" | "maintenance";
  maintenance: boolean;
  weight: number;
  activeSessions: number;
}

/**
 * Deterministic load-aware host selection.
 * Pinned hosts are honoured only when they are online and not draining.
 * Otherwise the lowest sessions/weight ratio wins; host id breaks ties so
 * repeated calls with the same state are stable (important for tests).
 */
export function selectHost(candidates: readonly HostCandidate[], pinnedHostId: string | null): HostCandidate | null {
  const usable = candidates.filter((h) => h.status === "online" && !h.maintenance);
  if (pinnedHostId) return usable.find((h) => h.id === pinnedHostId) ?? null;
  if (usable.length === 0) return null;
  return usable
    .slice()
    .sort((a, b) => {
      const loadA = a.activeSessions / Math.max(1, a.weight);
      const loadB = b.activeSessions / Math.max(1, b.weight);
      if (loadA !== loadB) return loadA - loadB;
      if (b.weight !== a.weight) return b.weight - a.weight;
      return a.id.localeCompare(b.id);
    })[0]!;
}
