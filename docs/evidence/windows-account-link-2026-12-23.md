# Existing local Windows account link/adopt (2026-12-23)

## Gap observed

- On the live host `HOST-LAN`, local Windows account `demouser` existed (enabled, in
  `Remote Desktop Users`, description `NetPlus portal user (Demo User)`), but no portal
  user was linked to it. Portal users were `admin` (no linked Windows account) and the
  temporary `tempadmin` (linked to auto-created local `tempadmin`).
- Admin → Users only displayed linked Windows accounts read-only. There was no UI or API
  to attach an existing local Windows account to a portal user, and creating a portal user
  with username `demouser` failed with `WINDOWS_ACCOUNT_EXISTS`. Existing app assignments
  still target portal users (never raw Windows accounts), so `demouser` could not be used
  as a launch identity without a link.

## Implemented

- **Link/unlink existing account to an existing portal user**
  - `packages/shared/src/windows-accounts.ts`: `WindowsAccountLinkInputSchema` (`hostId`, `sid`).
  - `apps/api/src/services/windows-provisioning.ts`:
    `linkExistingWindowsAccount` re-reads the live agent account list on an online,
    RDP-ready, management-elevated host; enforces host scope (organization host or the
    target user's own personal computer); accepts only local, non-protected accounts;
    rejects unknown, domain, protected and already-claimed accounts; enables the account
    for active users and adds it to `Remote Desktop Users` when missing; stores the link
    with `synced_password_version = 0` so launch stays closed until the next
    password-bearing login or an admin password reset pushes the portal password via
    `set-password`.
  - `unlinkUserWindowsAccount` removes only the `user_windows_accounts` mapping; the local
    Windows account (and any active RDP session) is not modified or deleted.
  - `apps/api/src/routes/admin-identity.ts`:
    `POST /api/v1/admin/users/:id/windows-accounts` and
    `DELETE /api/v1/admin/users/:id/windows-accounts/:hostId` require `users.write`, CSRF,
    rate limits and `assertCanManageTarget`; audited as `user.windows_account_linked`
    (warning) and `user.windows_account_unlinked` without secrets.
- **Explicit opt-in adoption during user creation**
  - `UserCreateSchema.linkExistingWindowsAccount` (default `false`), `linkExistingWindowsAccount`
    checkbox in the New user dialog. When ticked, `provisionNewPortalUser` lists accounts first
    and adopts a matching local account only if local, non-protected and unclaimed; it sets
    RDP membership/enabled state and sets the portal password on that account during creation.
    Without the opt-in, `ACCOUNT_EXISTS` still fails and rolls back as before.
- **Admin UI**
  - `apps/web/src/pages/admin/UsersPage.tsx`: the «حساب ویندوزی» cell now has
    «اتصال حساب ویندوزی» / «مدیریت حساب‌ها» opening a dialog to view linked accounts, unlink
    them, choose an online host and pick a local unprotected account (searchable VibeFarsi
    `Combobox`). Shows «در انتظار همگام‌سازی رمز» until synchronized and explains that the
    password syncs on next login/reset.
  - New-user dialog: «اتصال به حساب ویندوزی موجود با همین نام» checkbox.
  - `apps/web/src/pages/admin/AdminWindowsAccountsPage.tsx`: points admins to the Users column
    for linking existing accounts.
- Docs: `docs/RDP_FOUNDATION_AUTOMATIC_ACCOUNTS.md` updated with the explicit link/adopt flow,
  security bounds and multi-host adoption rollback caveat.

## Verification

- `pnpm -r typecheck` — pass (api, web, host-agent, shared).
- `pnpm --filter @netplus/api build` and `pnpm --filter @netplus/web build` — pass.
- `tests/integration/windows-provisioning.test.ts` on a disposable PostgreSQL cluster
  (`127.0.0.1:55446`, DB `netplus_test`): **9 passed** (6 existing + 3 new: link/password
  sync on next login/unlink; protected/unknown/domain/conflict/permission refusals; creation
  adoption only with explicit opt-in).
- Related unit/integration files re-run together: `tests/unit/windows-provisioning.test.ts`,
  `tests/unit/rdp-foundation-contracts.test.ts`, `tests/unit/host-management.test.ts`,
  `tests/unit/host-rdp.test.ts`, `tests/integration/windows-accounts.test.ts`,
  `tests/integration/rdp-launch.test.ts`, `tests/integration/personal-hosts.test.ts`,
  `tests/integration/rbac-escalation.test.ts` — **8 files, 32 passed**.
- Mocked Playwright against the built preview (`http://127.0.0.1:4174`, Chrome channel):
  `tests/e2e/rdp-ironrdp-page.spec.ts` filtered to `users admin|new user form` — **3 passed**
  (existing sync status, new link-existing dialog with protected account filtered out and
  POST body `{hostId, sid}`, new-user opt-in checkbox sends `linkExistingWindowsAccount: true`).
- Live unsigned beta.2 host hot-patched (backed up installed API/web dist to
  `.data/live-backup-20261223-link`, copied rebuilt dist, restarted `NetPlusAPI`):
  - `DEPLOY_OK`, service Running, `/health` 200, `/api/v1/health` 200.
  - Installed API hash `0b5139644847fdb61fc4d23815c2449e0602e9887c124e6d3f42cac7b58785d6`
    matches workspace build; web index references `assets/index-QYt4hI0_.js` (asset 200).
  - Authenticated temp super-admin against the live API: new link route returns 400
    `BAD_REQUEST` for `{}`; posting `hostId=HOST-LAN, sid=<demouser SID>` to `tempadmin`
    returns 409 `WINDOWS_ACCOUNT_ALREADY_LINKED` because `tempadmin` already has its own
    linked account (no state changed). `demouser` was not modified during verification.

## Honest limits / not done

- Full `pnpm test` and the full mocked/axe E2E suites were **not** re-run after this change;
  only the targeted files above.
- Unsigned installer artifacts were **not** rebuilt for this change; the existing host install
  was hot-patched directly (with backup). Clean-VM install/upgrade/rollback, production
  signing and the release blockers in `.project-state/NEXT_ACTION.md` remain unchanged.
- Multi-host rollback caveat: if creation with `linkExistingWindowsAccount` adopts an account
  and a later host fails after that adopted account's password was pushed, the portal user is
  rolled back and the new local account is deleted, but the adopted account's old password
  cannot be restored (an admin must reset that local account).
- Unlink does not terminate an already-active RDP connection; the mapping is removed so new
  NetPlus launches fail closed, and the local account remains manageable on the Windows
  accounts page. The live `demouser` link should be created by the admin through the new UI.

## Follow-up (2026-12-23, user feedback on misleading empty-state)

- Reported UI text: «حساب محلی غیرمحافظت‌شده و متصل‌نشده‌ای روی این میزبان نیست؛ حساب جدید را از
  صفحهٔ «حساب‌های ویندوز» بسازید.» It appeared when the only unprotected local account was already
  linked to the current user (portal `demouser` had just been created with local `demouser`).
- Fixed:
  - `GET /api/v1/admin/hosts/:id/windows-accounts` now returns `linkedUser: { id, username,
    displayName } | null` per account (joined from `user_windows_accounts` + `users`, no email).
  - Users link dialog shows accounts linked to other portal users as disabled options labelled
    «— متصل به <displayName>»; own linked accounts are omitted from the picker (already shown above).
  - Empty-state copy now distinguishes: no unprotected/SID local account, all linked to this user,
    all linked to other users, or a mix; it no longer tells the admin to create a new account when
    the real reason is an existing link, and explains that moving an account requires unlinking it
    from the current user first.
- Verification: `pnpm -r typecheck` pass; `windows-provisioning` + `windows-accounts` integration
  files 16 passed (including new `linkedUser` assertion); API/web builds pass; mocked Playwright
  Users tests 4 passed (new test covers disabled linked options and the mixed-link message).
- Second hot-patch deployed (same backup path overwritten with the previous patched dist, service
  restarted): API hash `8c47a1b04636d3adca254fbb655072e1fc4d8d9fcb859e949ea2bb57a3060f9b`, web asset
  `assets/index-BqAVXr1S.js`, health 200. Live HOST-LAN check: `demouser` linked→`demouser`,
  `tempadmin` linked→`tempadmin`; dialog for `demouser` lists `tempadmin — متصل به مدیر موقت`
  disabled, shows «حساب آزادی برای اتصال نیست؛ ... برای جابه‌جایی، اتصال فعلی را از همان کاربر قطع
  کنید.» and keeps the submit button disabled.
- Live portal user `demouser` (created 2026-12-23T01:57:27Z with `linkExistingWindowsAccount: true`)
  now exists and is linked/synced to local `demouser` (SID `…-1017`); `tempadmin` is linked to local
  `tempadmin` (SID `…-1020`); portal `admin` has no linked account. The local `demouser` account is
  unchanged otherwise (enabled, RDP).
