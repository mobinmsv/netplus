# Authorized session recording

Implemented 2026-12-02. This is an opt-in control, not hidden monitoring.

## Behavior

- Recording is written only when the session's **effective application policy** has `sessionRecording=true`. The effective policy includes assignment overrides and is stored in the session metadata at launch.
- The host-agent control plane records decoded frame payloads at a throttled evidence rate (`RECORDING_FPS`, default 2 fps), not every display frame. Each frame is stored as JPEG/WebP with a JSONL index.
- Files live under `RECORDING_DIR` (default `.data/recordings`) in a directory named by the session UUID. Paths are never derived from user-supplied strings.
- Retention is bounded by `RECORDING_MAX_MB` (default 2048); the oldest session directories are pruned when the limit is exceeded.
- Only `sessions.read` holders can list/download recordings, and listing writes a `session.recording_viewed` audit event. Org scoping is enforced.

## API

- `GET /api/v1/admin/sessions/:id/recordings` — list frames with seq/time/bytes/url; audit event.
- `GET /api/v1/admin/sessions/:id/recordings/:seq` — authenticated image stream.
- Admin → Sessions shows a recording button only for sessions whose policy requested recording; the dialog provides previous/next and per-frame download.

## Configuration

```dotenv
RECORDING_DIR=.data/recordings
RECORDING_MAX_MB=2048
RECORDING_FPS=2
```

## Verification

`tests/integration/recording.test.ts` proves:

1. a session with effective `sessionRecording=true` stores a frame;
2. the admin list and image endpoint return the stored JPEG;
3. a session with recording disabled stores nothing;
4. frames from a non-owning host are already blocked by the host-bound frame path.

## Limitations

- This is throttled evidence recording, not a full-motion session recorder, and not session shadowing.
- Recording starts only for new sessions after the policy is enabled; existing sessions keep their launch policy.
- Storage is local to the control-plane host; HA/object storage is not implemented.
- Privacy/consent policy and retention approval are deployment responsibilities.
