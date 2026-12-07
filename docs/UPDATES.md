# Signed updates and staged host-agent downloads (P-016)

**Status: verifier, publish/resolve/revoke API, verified staging, and a tested
apply/rollback core are implemented. There is still no real MSI apply, service
restart or previous-version restore on a host. Authenticode is still P-022.**

This is the honest scope of P-016:

| Part | State |
|---|---|
| Canonical manifest + Ed25519 verification (`packages/shared/src/update-manifest.ts`) | implemented, 30 unit tests |
| Offline signing CLI (`scripts/release/sign-update.mjs`) | implemented, ephemeral/key-file keys, refuses overwrite by default |
| Control-plane publish/list/revoke + public resolve (`apps/api/src/services/updates.ts`, `routes/updates.ts`) | implemented, migration `009_update_releases.sql` |
| Host-agent verified staging (`apps/host-agent/src/updater.ts`) | implemented; writes a marker and stops |
| Host-agent apply/rollback core (`apps/host-agent/src/update-apply.ts`) | implemented with injected installer/service ports; 51 unit tests including load/re-verify and rollback-integrity cases |
| Real MSI apply, service restart, previous-version restore on a host | **not implemented / BLOCKED** (needs x64 clean install and trusted artifacts) |
| Electron verifier helper (`apps/electron-client/src/updater.mjs`) | implemented, intentionally unused |
| Windows Authenticode / publisher identity | **not implemented** (P-022); self-signed lab only |
| Real release channel, CDN, key custody/rotation drill | **not implemented** |

## Apply/rollback core

`loadVerifiedStagedUpdate` re-verifies the signed manifest and re-hashes the
artifact before apply; it refuses marker/manifest version mismatch, an installed
version different from the staging origin, a rollback target below the manifest
floor, a missing/foreign artifact and revoked/expired keys. Rejected artifacts
are quarantined with a reason file.

**Residual:** the executor re-hashes the applied/previous packages immediately
before every installer operation, but it does not re-check the manifest
signature/expiry after load. The caller must load immediately before `apply()`
(or a future adapter must provide a re-verify callback inside the lock).

`UpdateExecutor` is dependency-free and takes an `InstallerRunner` and
`ServiceController`, so its state machine is tested without running `msiexec`.
It takes an exclusive lock with stale detection, writes `apply-state.json`
atomically (`prepared → installing → applied/failed/rolling_back`), stops the
service, runs install, treats Windows Installer `3010`/`1641` as
`reboot_required`, and on failure uninstalls the new package, installs the
operator-supplied previous MSI, restarts the service and records `rolled_back`.
`recover()` detects a crash during `installing` and never auto-runs an installer.
A real Windows `InstallerRunner`/service adapter is deliberately **not** shipped:
it must be wired only after the clean-VM matrix and trusted signing exist.


## Threat model covered

- A tampered manifest, artifact URL, size, hash, version, floor or expiry fails
  the Ed25519 signature check.
- An unknown or revoked key id is denied even if a public key remains pinned.
- A database writer cannot mint a valid release without the update private key;
  stored releases are re-verified on every public resolve.
- Expired or not-yet-valid manifests are rejected.
- A downgrade below the installed version, the manifest `minVersion`, or the
  `rollbackFloor` is rejected at verification, resolution and staging.
- The host stages only after the downloaded size and SHA-256 match the signed
  manifest; partial files are removed on failure.
- The update key is a separate Ed25519 key, not the control-plane key and not a
  host-enrollment key.

Not covered: a compromised build host with the update private key, OS-level
malware, driver/firmware updates, and publisher identity in Windows. A signed
manifest proves the bytes came from the update key; it does not make Windows
trust the installer.

## Manifest

```json
{
  "schemaVersion": 1,
  "product": "netplus",
  "channel": "stable",
  "version": "0.2.0",
  "platform": "win32",
  "arch": "x64",
  "minVersion": "0.1.0",
  "rollbackFloor": "0.1.0",
  "publishedAt": "2026-12-05T10:00:00.000Z",
  "expiresAt": "2026-12-19T10:00:00.000Z",
  "artifact": {
    "url": "https://updates.example.test/NetPlus-Host-Agent-0.2.0-x64.msi",
    "size": 53249806,
    "sha256": "379d00961559394ff50bf8a5eb55f372a56180f9f22f571e71de312a8dba23db"
  },
  "keyId": "update-2026-01",
  "signature": "base64url-ed25519-signature"
}
```

- `minVersion`: oldest installed version allowed to apply this release directly.
- `rollbackFloor`: absolute anti-rollback floor; a manifest below it is invalid.
- `publishedAt` / `expiresAt` must be UTC ISO-8601 and `expiresAt` must be later.
- Unknown fields, duplicate JSON keys and non-Ed25519 signatures are rejected.
- The signature covers sorted-key canonical JSON without the `signature` field,
  prefixed with `netplus-update-manifest-v1\n`. Signing is offline; see
  `scripts/release/sign-update.mjs --help`.

## Key handling

```powershell
# Create a dedicated update key. Never reuse CONTROL_KEY_DIR or an agent key.
node scripts/release/sign-update.mjs --init-key D:\secure\update-2026-01.pem --key-id update-2026-01
# Private key: D:\secure\update-2026-01.pem (mode 0600 where supported; restrict
# the Windows ACL yourself). Public key: D:\secure\update-2026-01.pem.pub.

# Sign a manifest. The .sig file contains the signature, payload SHA-256 and
# the public key; the private key is never printed.
node scripts/release/sign-update.mjs --manifest release.json --key D:\secure\update-2026-01.pem
```

The script refuses to overwrite an existing key or output unless `--force` is
given. `--ephemeral` generates an in-memory key for tests and writes the public
key into the `.sig` file.

Control-plane key ring (environment, not `config.ts`):

```powershell
$env:NETPLUS_UPDATE_PUBLIC_KEYS = '{"update-2026-01":"-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n"}'
# Or structured: '{"keys":{"update-2026-01":"..."},"revoked":["update-2025-12"]}'
$env:NETPLUS_UPDATE_REVOKED_KEYS = "update-2025-12"
```

With no key configured, publish returns `503 UPDATES_NOT_CONFIGURED` and the
public resolve endpoint returns `{ "update": null, "reason": "not_configured" }`.
To rotate, add the new key id, publish new releases, then add the old id to the
revoked list. Already-published releases signed by a revoked key stop resolving.

## API

| Method | Path | Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/admin/updates` | `settings.read` | list releases + key ring status |
| `POST` | `/api/v1/admin/updates` | `settings.write` + CSRF | verify and publish a signed manifest |
| `POST` | `/api/v1/admin/updates/:id/revoke` | `settings.write` + CSRF | revoke a release |
| `GET` | `/api/v1/updates/check` | public | resolve channel/platform/arch/current version |

Publish body:

```json
{
  "manifest": { "...": "signed manifest" },
  "rolloutPercent": 100,
  "artifactContentBase64": "optional small bytes for hash/size verification only"
}
```

`artifactContentBase64` is capped, hashed, compared and discarded. The server
never stores or serves artifact bytes; `artifact.url` must be operator-provided
HTTPS (plain HTTP only for loopback, or explicitly for a dev/lab environment
with `NETPLUS_UPDATE_ALLOW_HTTP_ARTIFACTS=true` outside production).

Public resolve response:

```json
{ "update": { "manifest": {}, "signature": "...", "keyId": "...", "version": "0.2.0",
  "channel": "stable", "platform": "win32", "arch": "x64",
  "artifact": { "url": "...", "size": 1, "sha256": "..." },
  "publishedAt": "...", "expiresAt": "...", "rolloutPercent": 100 }, "reason": null }
```

No release is a `200` with `update: null` and a reason such as `no_release`,
`up_to_date`, `below_min_version`, `release_expired`, `release_invalid`,
`rollout_not_selected`, `rollout_client_id_required`, `org_required` or
`unknown_org`. With more than one publishing organization, pass `?org=<slug>`.

## Host-agent staging

`apps/host-agent/src/updater.ts` is not wired into the agent entry point yet
(that file is P-041's hot file). The intended call is:

```ts
const stager = new UpdateStager({
  stageDir: "C:\\ProgramData\\NetPlus\\updates",
  keyRing: { keys: { "update-2026-01": publicKeyPem }, revoked: ["update-2025-12"] },
  platform: "win32",
  arch: "x64",
  channel: "stable",
});
const staged = await stager.stage({ manifest: response.update.manifest, currentVersion: "0.1.0" });
// staged.status === "staged", staged.apply === "deferred"; nothing was run.
```

The stager writes `artifact-<version>-<hash>.bin` and
`staged-<version>-<platform>-<arch>-<channel>.json` under `stageDir`. The marker
says `"status": "staged"` and `"apply": "deferred"`. A stale higher staged
version blocks staging a lower one. There is no spawn, shell, service control or
file replacement in this module.

## Electron helper

`apps/electron-client/src/updater.mjs` exports `verifyUpdateManifest`,
`verifyUpdateArtifact`, `verifyArtifactFile` and `readVerifiedManifestFile`.
`main.mjs` does not import it, there is no auto-update timer and there is no
unsigned fallback. Wiring it is a later Electron task (P-070) after P-016 merges.

## Tests

```powershell
pnpm exec vitest run tests/unit/update-manifest.test.ts tests/unit/sign-update-script.test.ts `
  tests/unit/agent-updater.test.ts tests/unit/electron-updater.test.ts tests/unit/update-keys.test.ts `
  tests/integration/updates.test.ts
pnpm exec tsc --noEmit -p apps/api/tsconfig.json
pnpm exec tsc --noEmit -p apps/host-agent/tsconfig.json
node --check scripts/release/sign-update.mjs
node --check apps/electron-client/src/updater.mjs
```

The integration suite uses ephemeral keys and a fake small artifact; no key or
artifact is committed. `tests/integration/updates.test.ts` drops `netplus_test`,
so run it through the parent/integrator serialization, not concurrently with
another integration suite.

## Remaining blockers

| Blocker | State | Detail |
|---|---|---|
| Real update channel / artifact storage | **NOT IMPLEMENTED** | The operator supplies a URL; this repository hosts nothing and has no CDN/release job. |
| Authenticode + timestamp | **P-022 BLOCKED** | A valid Ed25519 manifest does not make Windows trust an installer; no CA certificate/HSM is available. |
| Apply, service stop/start, rollback restore | **P-041** | The stager stops at a verified marker. Replacing a running agent or service safely needs P-041 and an installer/helper. |
| Key custody and rotation drill | **NOT PROVEN** | The CLI and revoked-key path are tested with ephemeral keys; no HSM/offline-ceremony or production rotation was exercised. |
| Public update endpoint abuse/rate limits | **PARTIAL** | The global API rate limit applies; there is no per-key/per-tenant release quota. |
