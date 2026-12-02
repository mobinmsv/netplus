# Tasks: RDP Compatibility Transport

Spec: `specs/008-rdp-transport/spec.md`

## Phase 4: build-only FreeRDP adapter

- [x] T008-01 [P] Record the browser-gateway design and threat model in `apps/api/src/transport/rdp/DESIGN.md` and `research/transports/RDP_FREERDP.md`.
- [x] T008-02 [P] Validate the server-configured FreeRDP launch and stdin-only credential handling in `tests/transport/freerdp-adapter.test.ts`.
- [ ] T008-03 Deploy a vetted browser-to-RDP gateway and a licensed RDS/Windows host (B-02).
- [ ] T008-04 Deliver a real browser RDP session with authorization and input/clipboard behavior.
- [ ] T008-05 Add negative/security acceptance for the gateway and RDS path.
- [ ] T008-06 Keep `TR-003` BLOCKED until end-to-end acceptance exists; the build-only adapter is not browser transport.

## Evidence rule

Checked tasks point to real code/tests/design documents. The adapter is build-only; none of these tasks may be used to claim RDP compatibility or runtime parity.