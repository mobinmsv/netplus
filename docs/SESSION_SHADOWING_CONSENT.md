# Session shadowing consent (Phase 6 / S6.5)

**Status: implemented and integration-tested; single control-plane instance.**
Phase 6 still has external security/identity blockers, so the overall gate is
NOT PASSED.

## Flow

1. An administrator with `sessions.read` and an interactive permission
   (`sessions.manage` or `sessions.shadow`) requests a shadow ticket for a
   running session with a live owner socket.
2. The API creates a `session_observers` row, a single-use 60-second ticket and
   a 15-minute observation window. The ticket travels in the observer page URL
   fragment, never in a request line or Referer.
3. The observer connects with the `npv1.<ticket>` WebSocket subprotocol. The
   gateway consumes the ticket (`connected_at`) but **does not attach the socket,
   send `ready`/`status`, or deliver any frame**.
4. The owner socket receives `shadow.request` with the observer id, label and
   expiry. The owner UI shows an explicit approve/deny prompt.
5. The owner sends `shadow.consent { observerId, approve }` on the owner-only
   session socket. The gateway re-checks that the request is pending, belongs to
   this session, and the sender is the session owner.
6. Approve: `consent_at`, `consent_by_user_id` are stored, the observer socket
   is attached, `ready`/`status` are sent, and `session.shadow_approved` +
   `session.shadow_started` are audited. Deny/timeout: the observer closes with
   `4008` and the request ends as `owner_denied`/`consent_timeout`.
7. The owner can send `shadow.stop` at any time; `endObserversForSession` closes
   every pending/active observer. Observer input, clipboard, window, quality,
   resize and display messages are refused and audited as `OBSERVER_READ_ONLY`.
8. Owner disconnect ends observation. Expiry ends it. The admin DELETE route
   ends the requesting admin's grants. No hidden mode exists.

## Security properties

- Consent is server-side and pre-attach; the browser cannot fake approval.
- The observer ticket is signed, short-lived, single-use, session/org/user-bound
  and replayed tickets are rejected.
- The observer is read-only; no observer message is forwarded to the host agent.
- The owner identity is taken from the authenticated session socket, not from a
  request body or client-supplied device identifier.
- Both approve and deny are audited; denial does not deliver a frame.
- The observer never receives webcam/audio/recording content.
- The `consent_at` conditional update makes approve/deny/expiry race exactly
  once.

## Evidence

- `tests/integration/session-shadowing.test.ts` — 12 passed:
  - ticket permission, metadata-only shape, org scope;
  - no `ready`/frame before consent;
  - owner approve; owner deny closes `observer_denied` with no frame;
  - replay rejection; read-only input refusal; clipboard not leaked;
  - audit chain; admin DELETE; expiry; owner stop; owner disconnect.
- `tests/unit/session-shadow-policy.test.ts` — policy/expiry helpers.

## Limits

- **Single control-plane instance:** the observer socket registry and consent
  timers are process-local. A two-node deployment needs a shared observer
  registry/broker (same HA blocker as S4.2).
- No recording of observed sessions; recording is a separate opt-in policy.
- No physical screen-reader/browser E2E for the owner consent prompt; the
  integration test drives the WebSocket flow and the UI builds/typechecks.
- Consent is for live view only; it is not a legal consent record, DLP control
  or a substitute for an OS isolation boundary.
- The observer page has no camera/audio; it is pixels/cursor only.
