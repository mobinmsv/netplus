import type { Db } from "../db/index.js";

/** Marks a launch ticket as consumed when the agent confirms a real session. */
export async function approveTicketUse(db: Db, sessionId: string): Promise<void> {
  await db.query("UPDATE launch_tickets SET used_at = coalesce(used_at, now()) WHERE session_id = $1", [sessionId]);
}

/** Enforces the published application policy on the control-plane side too. */
export async function loadSessionPolicy(db: Db, sessionId: string): Promise<{
  clipboard: string;
  fileTransfer: string;
  printing: boolean;
  audio: boolean;
  microphone: boolean;
  webcam: boolean;
  captureMode: string;
  allowedDirectories: string[];
  allowedExtensions: string[];
  fileSizeLimitMb: number;
  sessionRecording: boolean;
} | null> {
  const row = await db.query<{
    policy: Record<string, unknown>;
    effective_policy: Record<string, unknown> | null;
    kind: string;
  }>(
    `SELECT a.policy, a.kind, s.metadata->'policy' AS effective_policy
       FROM sessions s JOIN applications a ON a.id=s.application_id
      WHERE s.id=$1`,
    [sessionId],
  );
  const r = row.rows[0];
  if (!r) return null;
  // Prefer the policy resolved and tightened at launch (including assignment
  // overrides). Falling back to the base application policy keeps old sessions
  // readable, but new sessions must not silently lose their overrides.
  const p = r.effective_policy ?? r.policy ?? {};
  return {
    clipboard: String(p.clipboard ?? "disabled"),
    fileTransfer: String(p.fileTransfer ?? "disabled"),
    printing: Boolean(p.printing ?? false),
    audio: Boolean(p.audio ?? false),
    microphone: Boolean(p.microphone ?? false),
    webcam: Boolean(p.webcam ?? false),
    captureMode: String(p.captureMode ?? (r.kind === "desktop" ? "desktop" : "window")),
    allowedDirectories: Array.isArray(p.allowedDirectories) ? (p.allowedDirectories as string[]) : [],
    allowedExtensions: Array.isArray(p.allowedExtensions) ? (p.allowedExtensions as string[]) : [],
    fileSizeLimitMb: Number(p.fileSizeLimitMb ?? 100),
    sessionRecording: Boolean(p.sessionRecording ?? false),
  };
}
