# Tasks: Update System

Spec: `specs/020-update-system/spec.md`

## Phase 4: installer cross-reference (not an update system)

- [x] T020-01 [P] Keep `REF-018` scoped to the unsigned `021-installers` build and do not treat it as update-system evidence.
- [ ] T020-02 Add a signing key/Authenticode verification and a signed update manifest.
- [ ] T020-03 Implement update channels, LTS/release-channel policy, service-safe apply and rollback.
- [ ] T020-04 Add negative tests for tampered/lower-version/unsigned updates.
- [ ] T020-05 Run a clean-VM update/rollback acceptance before changing `SEC-012`.

## Evidence rule

Unsigned build success is not update-system acceptance. This group stays BLOCKED until signing, verification and rollback are tested.