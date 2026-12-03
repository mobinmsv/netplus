import { describe, expect, it } from "vitest";
import {
  resolveClipboardPaste,
  type ClipboardTransferRow,
} from "../../apps/api/src/services/clipboard-files.js";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const HOST_ID = "33333333-3333-4333-8333-333333333333";

function row(overrides: Partial<ClipboardTransferRow> = {}): ClipboardTransferRow {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    user_id: USER_ID,
    session_id: SESSION_ID,
    host_id: HOST_ID,
    direction: "upload",
    status: "completed",
    filename: "note.txt",
    detail: { remotePath: "C:\\Transfers\\session-1\\note.txt" },
    ...overrides,
  };
}

function resolve(rows: (ClipboardTransferRow | null)[], overrides: { allowedExtensions?: string[]; transferIds?: string[] } = {}) {
  return resolveClipboardPaste({
    sessionId: SESSION_ID,
    userId: USER_ID,
    hostId: HOST_ID,
    transferIds: overrides.transferIds ?? rows.map((entry) => entry?.id ?? "missing"),
    rows,
    allowedExtensions: overrides.allowedExtensions ?? [],
  });
}

describe("control-plane clipboard paste authorization", () => {
  it("accepts completed uploads bound to the same session, user and host", () => {
    const result = resolve([row()]);
    expect(result).toEqual({
      ok: true,
      files: [{ transferId: "44444444-4444-4444-8444-444444444444", path: "C:\\Transfers\\session-1\\note.txt", filename: "note.txt" }],
    });
  });

  it("rejects another user's, session's or host's transfer", () => {
    expect(resolve([row({ user_id: "someone-else" })])).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_FORBIDDEN" });
    expect(resolve([row({ session_id: "another-session" })])).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_FORBIDDEN" });
    expect(resolve([row({ host_id: "another-host" })])).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_FORBIDDEN" });
  });

  it("rejects downloads, unfinished or missing uploads and malformed ids", () => {
    expect(resolve([row({ direction: "download" })])).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_FORBIDDEN" });
    expect(resolve([row({ status: "pending" })])).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_NOT_READY" });
    expect(resolve([null])).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_NOT_FOUND" });
    expect(resolve([row()], { transferIds: [] })).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_IDS_INVALID" });
    expect(resolve([row()], { transferIds: [row().id, row().id] })).toMatchObject({
      ok: false,
      code: "CLIPBOARD_TRANSFER_IDS_INVALID",
    });
  });

  it("rejects unsafe remote paths, basename mismatch and extension denial at paste time", () => {
    expect(resolve([row({ detail: { remotePath: "C:\\Transfers\\session-1\\..\\Windows\\win.ini" } })])).toMatchObject({
      ok: false,
      code: "CLIPBOARD_TRANSFER_PATH_INVALID",
    });
    expect(resolve([row({ detail: { remotePath: "C:\\Transfers\\session-1\\other.txt" } })])).toMatchObject({
      ok: false,
      code: "CLIPBOARD_TRANSFER_PATH_INVALID",
    });
    expect(resolve([row({ detail: {} })])).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_PATH_INVALID" });
    expect(resolve([row({ filename: "payload.exe", detail: { remotePath: "C:\\Transfers\\session-1\\payload.exe" } })], {
      allowedExtensions: [".txt"],
    })).toMatchObject({ ok: false, code: "CLIPBOARD_EXTENSION_DENIED" });
  });

  it("rejects duplicate remote paths and a zero-sized or missing row list", () => {
    const first = row();
    const second = row({ id: "55555555-5555-4555-8555-555555555555" });
    expect(resolve([first, second])).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_IDS_INVALID" });
    expect(resolve([])).toMatchObject({ ok: false, code: "CLIPBOARD_TRANSFER_IDS_INVALID" });
  });
});
