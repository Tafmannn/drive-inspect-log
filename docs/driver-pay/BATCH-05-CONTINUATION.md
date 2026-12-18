# Driver Pay Batch 05 — continuation checkpoint (18 December 2026)

## Authority and boundaries

The owner asked Claude to take over from the ChatGPT continuation (`chatgpt/driver-pay-batch-01`, draft PR #224, head `575e8b82`) and keep it consistent. This work continues on `claude/busy-turing-dd62pp`, based on that head. No merge to `main`, production deployment, hosted database write, real payment, email or pilot activation is authorised.

**Merge warning.** The Supabase GitHub integration applied PR #220's migrations to production about 40 seconds after it merged to `main`. Merging this branch would apply every Driver Pay migration (Batches 01–05) to production straight away. Decide on that integration before any merge.

## 05a — Owner on/off switch (this checkpoint)

The original Batch 00B brief prohibits enabling the driver pay feature in production. Up to Batch 04, though, the branch exposed `/control/driver-pay` and its menu item to every admin, and the RPCs were callable as soon as the migrations existed. This checkpoint makes the module off by default, so merging the code does not switch it on.

- **Switch:** `app_settings.DRIVER_PAY_ENABLED`, alongside the existing owner switches (Super Admin → Settings → Feature switches; super-admin-only RLS; "risky" so it asks first). With no row, or any value other than `true`/`"true"`, it is off. The migration does not create the row.
- **Database (`20261218101900_driver_pay_05_feature_switch.sql`):**
  - New `driver_pay.feature_enabled()`, which is private and executable by no API role.
  - `driver_pay.require_agreement_org` is the shared gate for every staff Driver Pay RPC from Batch 01 onwards. It now refuses with `DRIVER_PAY_FEATURE_DISABLED` while the switch is off. It checks the switch after the caller's own authentication, role and permission checks, so `UNAUTHENTICATED`, `DRIVER_PAY_ADMIN_ONLY` and the other auth errors still take precedence.
  - The hourly `run_draft_scheduler` returns 0 without preparing or recording anything.
  - `statement_actor_allowed`, used by the service-role statement archive and claim path, is false.
  - Batch 00B legacy pay terms call `require_permission` directly and are deliberately **not** gated, because they are already live on driver profile screens.
  - No data changes.
- **App:**
  - The menu item carries `featureFlag: "DRIVER_PAY_ENABLED"`, and `useControlNavigation` hides it while the switch is off. This applies to super admins too, and to the case where the switch can't be read.
  - The command palette now uses the same filtered menu. Before this it listed every item regardless of role.
  - The route renders `DriverPayRoute`, which shows a "switched off" notice instead of the workspace.
  - Flag reads use the existing 5-minute cache. The database refuses requests from a stale tab anyway.
- **Tests:**
  - `supabase/tests/driver_pay_05_feature_switch.sql` covers:
    - absent, false and object values read as off; legacy string `"true"` reads as on;
    - auth error precedence;
    - the admin and super-admin refusal;
    - legacy terms still readable;
    - staff cannot write the switch;
    - the scheduler does nothing while off and runs once on;
    - the statement path closes and reopens;
    - the reader function is not exposed.
  - Existing Batch 01–04 SQL entry tests (agreements, segments, earnings chain) and the HTTP harness switch the module on inside their own disposable fixtures. The rollback rehearsal now reverses 019 first and re-applies it last.
  - Vitest: `src/test/driver-pay-feature-switch.test.tsx` (8 tests), plus one assertion in `feature-flags-card.test.tsx`.

### Verification (local, synthetic only)

- Full disposable-DB scenario run (`run-local-scenarios.sh`) on PostgreSQL 17 with real pg_cron/http. Every Driver Pay scenario passed, including the new switch test and the reverse/re-apply rehearsal, as did the API DDL privileges, abort workflow and Digital ID scenarios.
- `npm run release:validate`: migration ordering, re-apply safety, rollback coverage, static RLS/edge-function checks, typecheck, build, vitest and secret scan all PASS. The dependency audit and lint ratchet return the same WARNING as before this change. Live-DB checks were NOT_EXECUTED, which is expected.
- Full Vitest: 266 files / 2,717 tests passed. Typecheck clean. ESLint clean on every touched file.
- The loopback GoTrue/PostgREST HTTP harness was not run at the 05a checkpoint. It was run later; see the 05b–05d verification. No hosted Storage, Vault or Edge checks. No browser visual QA.

### Caveat

Any later migration that re-runs the Batch 01 agreements migration, or redefines `require_agreement_org`, `run_draft_scheduler` or `statement_actor_allowed`, must keep the `driver_pay.feature_enabled()` check. Several SQL tests re-include older migrations for re-apply checks; that is fine inside their rolled-back transactions.

## 05b — Reviewed partial and replacement corrections

Migration `20261218102000_driver_pay_05_partial_corrections.sql`.

- `driver_pay_review_partial_correction` takes a locked item and its exact corrected net and VAT (minor units, signed). It returns the original and corrected amounts and the difference to post. It also returns how that difference lands: reduction of the unpaid balance, carried credit, additional payable, any new-lock credit offset, and the settlement's current unpaid balance. A fingerprint covers all of it.
- `driver_pay_approve_partial_correction` needs that fingerprint, a corrected-evidence reference, a review reference and a reason. Exact retries and conflicts behave like Batch 02. It posts only the difference through the Batch 02 correction ledger, using the same rules: a reduction lowers what's unpaid first, and an already-paid excess becomes a credit; an increase is locked as a separate correction obligation.
- New append-only `driver_pay.correction_details` records the type (partial or replacement), the original and corrected amounts, and the evidence. The locked item, any statement already issued and earlier corrections are not changed.
- Refused cases:
  - a 0/0 amount (use the full reversal);
  - an unchanged amount;
  - VAT added to an item that had none;
  - VAT with the opposite sign to the amount;
  - an item that is already corrected;
  - an item that is itself a correction.
- Profitability now uses the corrected amount for partially corrected sources; only full reversals are excluded.
- UI, under Settlements → locked settlement:
  - "Correct a locked item to a new amount" (review → confirm → approve);
  - a correction history that shows each correction's type and original → corrected amount.

**Limit carried over:** each locked item can still be corrected once, whether by full reversal or by a new amount. A second change to the same item needs a new design decision.

## 05c — Independent split-leg check

Migration `20261218102200_driver_pay_05_split_route_verification.sql`.

- On a job with two or more legs, a leg's work record can't be approved for pay until it has passed an independent check. The check is recorded with `driver_pay_verify_split_leg` and needs:
  - the current signed-handover proof;
  - the road miles confirmed from the checker's own route evidence;
  - a route evidence reference and a reason.
- The checker must be an active admin or super admin. They must not be the person who planned the leg, and not the person who registered its handover proof.
- A "verified" check must confirm exactly the planned miles. A mismatch has to be recorded as "disputed", and the leg stays held.
- Checks are append-only (`driver_pay.split_leg_verifications`). A new handover proof means the leg needs a new check.
- UI: Earnings → work review shows "Independent leg check" for split legs.
- **Scope:** this gates new evidence approvals only, so work approved before this migration is not re-opened. The app does not look up routes; the checker supplies the evidence.

## 05d — Unusual finance activity (super admins)

Migration `20261218102100_driver_pay_05_finance_alerts.sql`. `driver_pay_finance_alerts(from, to)` covers at most 366 days and needs the new `driver_pay.alerts.view` permission, which is super admin only.

It works the alerts out from the ledger on every call and stores nothing. It sends nothing and blocks nothing. The alerts are:

- **High:**
  - a bank transfer was reversed;
  - a correction was made after cash was paid;
  - pay increased after it was locked.
- **Medium:**
  - more than one transfer to a driver on the same day;
  - a transfer over 3× the median of the driver's last three or more transfers;
  - a reduction of half or more of an item;
  - an advance or overpayment was recorded;
  - the same person approved and paid.
- **Low:** activity between 22:00 and 06:00 London time.

UI: Review inbox → "Unusual finance activity", shown to super admins only.

**These thresholds are untested defaults and need the owner's sign-off.**

### Verification for 05b–05d (local, synthetic only, 18 December 2026)

- **SQL:**
  - fresh disposable Postgres 17 replay of all 152 migrations;
  - all 68 local scenarios pass, including the 05 partial-corrections, finance-alerts and feature-switch tests;
  - the extended earnings chain passes; it covers split-leg independence, mismatch, dispute, retry/conflict and immutability;
  - the 00B rollback rehearsal passes; it now runs the 05b–05d down scripts and re-applies the migrations.
- **App:**
  - `npm test` passes: 267 files, 2,724 tests, including the new `Batch05Controls.test.tsx`;
  - typecheck and the touched-file ESLint run are clean;
  - `npm run release:validate` ends in WARNING only for the dependency-audit and lint-backlog items, which were there before this batch.
- **Real local login and API services:** 234 checks pass with real GoTrue v2.200.0 and PostgREST v12.2.3, using genuine password sign-ins. They run on loopback against the throwaway database, with a throwaway JWT secret. 34 of the checks are new for Batch 05:
  - drivers, customers, suspended staff and other organisations are refused every new function;
  - admins are refused the finance alerts, which super admins can read;
  - an alert range over 366 days is refused;
  - a forged correction fingerprint is rejected;
  - two simultaneous approvals of the same correction record it once;
  - a changed retry conflicts, and a second correction of the same item is refused;
  - the correction history and the balances move exactly as reviewed;
  - a single-leg job can't be split-checked;
  - switching the module off refuses staff reads and alerts, and switching it back on restores them;
  - the two new private tables can't be reached through the API.
- **Not run:** any hosted staging check and any production check.

### Caveat for later migrations

05a and 05b redefine functions first created in older migrations:

- `require_agreement_org`, `run_draft_scheduler` and `statement_actor_allowed` (from 0300, 1200 and 1600);
- `profitability_lines` (from 1400).

Re-running one of those older migrations on its own would put back the old definitions. Re-apply the 05 migrations after any such re-run.

## Staging apply (18 December 2026, owner-approved)

The owner asked for the Driver Pay migrations to be applied to staging (`mfedxybzajdgavzmajkl`). This was done with the reworked `.github/workflows/sync-staging.yml`, dispatched from this branch.

**Rehearsal run 50408218520**, with no writes:
- the live staging identity marker was verified;
- a fresh runner-local backup was taken (dump sha256 `d419fee0…` and `00ddab0a…`);
- it was restored into a disposable local Supabase and all 55 tables matched staging by row count and content digest;
- all 21 pending migrations rehearsed cleanly, in order, on that copy.

**Apply run 50408649443:**
- the backup, restore check and rehearsal were repeated;
- `target-guard` confirmed the staging write approval and the identity marker;
- all 21 migrations were applied: `20261218020000_invoice_email_worker_schedule` (already in production) and `20261218100300`–`20261218102200`.

**Read-only checks after the apply:**
- nothing is pending;
- `DRIVER_PAY_ENABLED` is absent, so `driver_pay.feature_enabled()` is false;
- there are 77 public Driver Pay RPCs, none executable by `anon`;
- `authenticated` has no usage on the `driver_pay` schema;
- the 38 private tables hold 0 rows;
- the `invoice-email-outbox` cron job is still inactive;
- 36 `driver_pay.*` permissions are seeded;
- `driver-pay-draft-scheduler` is scheduled, but it does nothing while the module is off.

**Supabase security advisor:**
- **Expected by design:** the Driver Pay findings are "authenticated can execute SECURITY DEFINER" (the staff RPCs, guarded internally) and "RLS enabled, no policy" (the private tables, which deny direct access).
- **No new anonymous exposure.**

**Not yet done on staging:**
- switching the module on;
- a signed-in walkthrough;
- hosted Storage, Vault and Edge checks for statement delivery;
- the Supabase Storage bucket checks.

## Still to do (unchanged from Batch 04 unless noted)

- Owner sign-off of the 05d alert thresholds and of the one-correction-per-item limit.
- Dependency advisories: 3 critical, 1 high (Vite, Vitest, tinypool, react-router).
- Financial-policy sign-off.
- Staging: migrations applied (above). Still to do there: the switch-on and signed-in walkthrough, plus the hosted Storage/Vault/Edge checks. Then the pilot and go-live, which remain owner decisions.

## Rollback

`supabase/rollback/20261218101900_driver_pay_05_feature_switch.down.sql` restores the three ungated definitions and drops `feature_enabled()`. It holds no data. Run it before the Batch 04 and earlier down scripts. The 05b–05d down scripts (`20261218102200…`, `…102100…`, `…102000…`) run first, newest first. `102200` refuses once any leg check exists and `102000` once any correction detail exists (a forward fix is needed then); `102100` stores no data and only removes the alerts function and permission. To contain an incident without rolling back, turn the switch off: the database then refuses every staff Driver Pay request, and all financial records stay intact.
