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
- **Not run:** the loopback GoTrue/PostgREST HTTP harness. Its fixture was updated to switch the module on, but it was not executed in this session. No hosted Storage, Vault or Edge checks. No browser visual QA.

### Caveat

Any later migration that re-runs the Batch 01 agreements migration, or redefines `require_agreement_org`, `run_draft_scheduler` or `statement_actor_allowed`, must keep the `driver_pay.feature_enabled()` check. Several SQL tests re-include older migrations for re-apply checks; that is fine inside their rolled-back transactions.

## Still to do (unchanged from Batch 04 unless noted)

- Batch 05 proper:
  - controlled partial/replacement source corrections;
  - verified split-job handover and route capture;
  - unusual finance-activity alerts for super admins.
- Dependency advisories: 3 critical, 1 high (Vite, Vitest, tinypool, react-router).
- Financial-policy sign-off.
- Staging rollout with hosted Storage/Vault/Edge checks, backup/restore, pilot and go-live. These remain owner decisions.

## Rollback

`supabase/rollback/20261218101900_driver_pay_05_feature_switch.down.sql` restores the three ungated definitions and drops `feature_enabled()`. It holds no data. Run it before the Batch 04 and earlier down scripts. To contain an incident without rolling back, turn the switch off: the database then refuses every staff Driver Pay request, and all financial records stay intact.
