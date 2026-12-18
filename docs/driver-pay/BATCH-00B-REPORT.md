# Axentra Driver Pay & Settlements — Batch 00B report

Security remediation and implementation readiness. Truth Mode.

- **Branch:** `claude/busy-turing-dd62pp`. Nothing is merged, deployed, or applied to staging or production.
- **Date of evidence:** 18 Dec 2026.
- **Status: Batch 00B is NOT complete.** The development-branch work below is finished and verified locally. Several items still need owner approval or a hosted environment that this session could not use (§15).

Labels used throughout:
**VERIFIED** = I ran it and saw the result (command or query given).
**UNTESTED** = written but not run.
**ASSUMPTION** = not checked.
**RECOMMENDATION** = proposed only.

---

## 1. Revised environment verification (N-02)

### Facts (VERIFIED)
| Item | Evidence |
|---|---|
| The committed `.env` targets **production** `lynkvfduzqdyvlzgriyh`. The URL, `VITE_SUPABASE_PROJECT_ID` and the publishable-key JWT `ref` all agree. | `.env`; `src/test/n02-environment-guard.test.ts` |
| Production Supabase is "Vehicle App" `lynkvfduzqdyvlzgriyh`, PG 17.6, eu-west-1. Staging is `axentra-staging` `mfedxybzajdgavzmajkl`, PG 17.6, eu-west-2. | Supabase MCP `list_projects` |
| Staging carries a positive identity marker: `COMMENT ON DATABASE` = `axentra-staging:mfedxybzajdgavzmajkl`. Production has **no** marker (default comment). | read-only `shobj_description` query on both projects |
| Vitest already injected an inert loopback URL (`vitest.config.ts`). It had no network guard. | file review |
| Production builds already fail closed for a wrong target (`checkSupabaseTarget` in `vite.config.ts`). Vercel previews must target staging. | existing `src/test/supabase-target.test.ts` |
| **Gap:** `vite` (dev server) had no check, so a dev server started from the committed `.env` talks to production. | `vite.config.ts` review |
| **Gap:** repo DB scripts guarded only by URL substring checks, or none. `seed-staging.sql` had a guard that was a no-op by default. | file review |

### Safeguards implemented
| Workflow | Safeguard | Fails closed on |
|---|---|---|
| Local dev server (`vite`) | `checkDevServerTarget` (`src/lib/supabaseTarget.ts`), wired into `vite.config.ts` for `serve` only (not build, not preview, not Vitest) | production (unless `AXENTRA_ALLOW_PRODUCTION_DEV=lynkvfduzqdyvlzgriyh`), unrecognised project, conflicting URL/project-id/key identities, loopback mixed with a hosted identity, secret or service-role keys |
| Unit tests | `src/test/setup.ts` network guard rejects any `fetch` to `*.supabase.co/.com/.in` | any hosted Supabase request |
| DB mutation scripts | `scripts/env-guard/target-guard.mjs --mutation [--verify-live]` | production (always); staging without `AXENTRA_STAGING_WRITE_APPROVAL=mfedxybzajdgavzmajkl`; unknown host or project; conflicting identities. `--verify-live` also reads the DB identity marker and refuses a loopback port that reaches staging (tunnel) or an unmarked loopback DB |
| Local disposable DB identity | `scripts/env-guard/mark-local-disposable.sh` marks only a fresh loopback DB with an empty ledger | non-loopback, a staging marker, a populated ledger, or a hosted URL env var present |
| Wired in | `restore-production-baseline.sh`, `run-local-scenarios.sh`, `local-backup-restore-probe.sh`, `rehearse-baseline-local.sh`, `sync-staging-migrations.sh --apply`, `staging/apply-phase1-staging.sh`, CI `free-tier-db.yml` (self-test plus marker after `supabase db start`) | as above |
| Seed | `scripts/staging/seed-staging.sql` now requires the staging or local-disposable marker | production and any unmarked DB |
| Supabase CLI | `scripts/supabase-safe.sh` wraps `db push/reset/seed/execute` and `migration up/repair/squash` and resolves the target from `--db-url`, `--project-ref` or the linked ref | production, unapproved staging, unlinked target, undeclared local |
| Production release | **unchanged**: `.github/workflows/production-release.yml` keeps its explicit production link and environment approval | n/a |
| Preview deployments | **unchanged**: the existing build check requires staging for `VERCEL_ENV=preview` | n/a |

### Verification (VERIFIED)
- `node scripts/env-guard/target-guard.mjs --self-test`: 21 cases passed.
- `src/test/n02-environment-guard.test.ts`: dev-server, network-guard and DB-guard behaviour, including the committed production `.env` being refused.
- Live refusals, each exit 2:
  - production `--project-ref`
  - unapproved staging `--db-url`
  - unlinked `db push`
  - undeclared local `db reset`
  - loopback DB marked as staging ("tunnel")
  - unmarked loopback DB
- The marked local DB was accepted.
- A fresh local rehearsal ran end to end with the guards active (§10).

### Limits
- I could not run the guarded wrapper against a real Supabase CLI. The CLI is not installed here, so only the refusal paths were exercised.
- The `sync-staging.yml` "apply" path already required `STAGING_BACKUP_VERIFIED=YES`, which the workflow never sets, so it already failed closed. It now also needs the approval token.
- **Owner decision needed (§15-B2):** if the Lovable editor preview runs `vite` (dev) against production, it will now refuse to start until `AXENTRA_ALLOW_PRODUCTION_DEV` is set in that environment. I could not observe how Lovable starts the app.

## 2. Production metadata parity findings (read-only)

All production access was catalogue-only `SELECT`s through Supabase MCP. No row data was read and nothing was written.

| Check | Production | Repo / baseline | Result |
|---|---|---|---|
| Migration ledger | 127 rows, max `20261204225510` | 127 files, identical version list | **parity** (VERIFIED) |
| `driver_profiles` RLS policies (insert, select, update) | include `user_id = auth.uid()` on SELECT and UPDATE | same in baseline | **N-01 confirmed** |
| `pay_rate`, `pay_basis`, `payout_terms` column grants | `authenticated`: SELECT, INSERT, UPDATE, REFERENCES; `anon`: SELECT, REFERENCES | same | exposure confirmed |
| Table grants | `anon` SELECT/TRUNCATE/TRIGGER/REFERENCES on `driver_profiles`; `anon` and `authenticated` ALL on `expenses` and `active_driver_profiles` | same | defence-in-depth gap (RLS gives anon no rows; TRUNCATE is not RLS-governed, but PostgREST does not expose it) |
| `driver_profiles` triggers | digital-ID state guard (non-financial fields only), `updated_at`, digital-ID change | same | no financial write guard |
| `expenses` policies | driver branch = `driver_owns_job(job_id)` (current assignment) | same | **F-01 confirmed** |
| `expenses` columns | `driver_id text` is the only claimant field | same | F-01 confirmed |
| `axentra_private` schema ACL | `postgres=UC` only | n/a | private schemas are not reachable by API roles |
| Security advisor | 2 anon-executable SECURITY DEFINER functions (`qr_lookup`, `qr_confirm`, by design); 38 authenticated-executable SECURITY DEFINER functions; leaked-password protection disabled; 2 tables with RLS on but no policies (`invoice_number_counters`, `push_config`) | n/a | pre-existing, unchanged by 00B |

## 3. Security remediation details

### N-01: driver pay terms (`20261218100000_driver_pay_n01_restrict_legacy_pay_terms.sql`)
1. **New private schema `driver_pay`.** No privileges for `anon` or `authenticated`. Default function EXECUTE is revoked from PUBLIC.
2. **Relocation, which removes the read exposure as well as the write path.** `pay_rate`, `pay_basis` and `payout_terms` are copied unchanged to `driver_pay.legacy_pay_terms`:
   - `pay_rate` keeps its unconstrained `numeric` type.
   - Every copied row is marked `verification_status='unverified_legacy'`. There is no "verified" state: these values are never a pay agreement.
   - The originals are then set to NULL with `updated_at` triggers disabled.
   - A CHECK constraint keeps them NULL.
   - The columns are **kept**, so `select('*')` in DriverProfileForm, DriverReadOnlyProfile, DriverProfileDetail, DriverDigitalId and the onboarding wizard keeps working.
3. **Write guard.** `guard_driver_profile_financial_fields` blocks non-admin API callers from changing `bank_captured` or `employment_type`, or from inserting non-default values for them. `service_role` (edge functions) is unaffected.
4. **Narrow RPCs.** These are SECURITY DEFINER because callers have no privilege on `driver_pay`. Each has `search_path=''`, fully qualified names, and checks identity, active account, admin role, `driver_pay.*` permission, organisation and the referenced entities.
   - `driver_pay_list_legacy_terms(ids)`: same organisation for admins; super-admin sees all organisations.
   - `driver_pay_set_legacy_terms(...)`: validates basis and range, requires rate and basis together, requires a reason, records `admin_entered_unverified`, and returns "not found" for other organisations (no cross-org oracle).
   - `driver_pay_list_audit_events(...)`: super-admin only, even if an allow-override is granted.
5. **Append-only audit.** `driver_pay.audit_events` rejects UPDATE, DELETE and TRUNCATE for every role, including the table owner. A `legal_hold` column is prepared. No retention job exists.
6. **Grants.** `anon` loses everything on `driver_profiles` and `active_driver_profiles`. `authenticated` loses TRUNCATE, TRIGGER and REFERENCES there.

### F-01: expense ownership (`20261218100100_driver_pay_f01_expense_ownership.sql`)
**Server-stamped columns:**
- `submitted_by_user_id`: always `auth.uid()` for API callers.
- `claimant_driver_profile_id` and `incurred_by_driver_profile_id`: a driver is forced to themself; a mismatch raises `EXPENSE_CLAIMANT_SPOOF`.
- `run_id`: forced to `jobs.current_run_id`.
- `job_segment_id`: reserved, NULL.
- `funded_by`: `unknown` by default. Drivers may only choose `unknown` or `driver_personal`.
- `ownership_source`: one of `legacy_unattributed`, `driver_self`, `admin_on_behalf`, `admin_company_cost`, `admin_attributed`, `system`.

**Rules:**
- The expense's organisation must equal the job's organisation for every caller. This closes an admin cross-org attach gap.
- Named drivers must be in the same organisation.
- **Admin on-behalf:** submission is attributed `admin_on_behalf`. A company-funded cost has no claimant (no duplicate reimbursement). `driver_personal` without a claimant is refused.
- **Immutability:** submitter, run, segment and created_at cannot change. Only admins may change claimant, ownership, job or organisation; each change is audited with previous values in append-only `driver_pay.expense_ownership_events`.
- **Access:**
  - Read: claimant, or, for `legacy_unattributed` rows, the currently assigned driver (unchanged pre-00B rule).
  - Modify: claimant only, until invoiced. This preserves ownership across reassignment.
  - Legacy rows become admin-edit-only.
  - Storage upload and delete for receipts follow the modify rule; receipt reads follow the read rule.
- **No backfill from assignment and no approval state.** Reimbursement approval is Batch 01, and every reimbursement needs explicit admin approval.

## 4. Changed files and proposed migrations

**Migrations (proposed; applied only to local disposable DBs):**
- `supabase/migrations/20261218100000_driver_pay_n01_restrict_legacy_pay_terms.sql`
- `supabase/migrations/20261218100100_driver_pay_f01_expense_ownership.sql`
- `supabase/rollback/…20261218100000….down.sql`, `supabase/rollback/…20261218100100….down.sql`

**SQL tests:** `supabase/tests/driver_pay_00b_security.sql`, `supabase/tests/driver_pay_00b_rollback.sql`

**Environment guard:** `scripts/env-guard/target-guard.mjs`, `scripts/env-guard/mark-local-disposable.sh`, `scripts/supabase-safe.sh`

**Edited scripts and CI:**
- `scripts/free-tier/{restore-production-baseline,run-local-scenarios,local-backup-restore-probe,rehearse-baseline-local}.sh`
- `scripts/sync-staging-migrations.sh`
- `scripts/staging/apply-phase1-staging.sh`
- `scripts/staging/seed-staging.sql`
- `.github/workflows/free-tier-db.yml`

**App:**
- `src/lib/driverPayLegacyTerms.ts` (new)
- `src/lib/supabaseTarget.ts`
- `vite.config.ts`
- `src/features/control/hooks/useControlProfitabilityData.ts`
- `src/features/control/hooks/useControlDriversData.ts`
- `src/features/onboarding/pages/DriverOnboardingWizard.tsx`
- `src/features/onboarding/pages/DriverProfileDetail.tsx`

**Tests:** `src/test/setup.ts`, `src/test/n01-legacy-pay-terms.test.ts`, `src/test/n02-environment-guard.test.ts`

**Docs:** this file.

## 5. Dependency and compatibility analysis (N-01 / F-01)
| Consumer | Before | After | Status |
|---|---|---|---|
| Driver profile (driver-only users) | `DriverReadOnlyProfile` `select('*')` | still works; pay columns NULL | unit-tested surface; SQL-verified read |
| Driver profile (admin and driver dual role) | `DriverProfileForm` upsert (no pay fields) | works; employment_type/bank_captured are admin-held, so the dual-role admin passes the guard | SQL-verified admin path |
| Onboarding wizard (admin) | wrote `payout_terms` to `driver_profiles` | reads and writes it through the RPC with a reason; rate and basis are preserved | typechecked; existing wizard test passes; **UNTESTED in a browser** |
| Driver detail (admin) | `select('*')` showed payout terms | merges terms from the RPC | typechecked; **UNTESTED in a browser** |
| Control Drivers list / completion % | selected `payout_terms` | from the RPC; a lookup failure leaves the value unknown rather than failing the list | typechecked |
| Profitability report | `driver_profiles.pay_rate/pay_basis` | `driver_pay_list_legacy_terms`; same margin maths; unknown stays unknown | `report-hooks-exclude-test-data` and `profitability-margin` tests pass |
| Attention Center | `bank_captured` read | unchanged (still on `driver_profiles`) | n/a |
| Digital ID | `select('*')` and a trigger on `is_active`, `archived_at`, `org_id`, `full_name` | unaffected; the migration's UPDATE touches only the pay columns | Digital ID SQL suite passes after the migration |
| Edge functions (`user-lifecycle`, `send-push`, `_shared/auth`) | service_role, no pay fields | unaffected (the guard exempts service_role) | code review |
| Views | `active_driver_profiles` has no pay columns | API-role write grants removed | VERIFIED |
| Offline / cache | no offline queue writes `driver_profiles`; expenses are online-only (drafts in localStorage, no queued inserts) | React Query caches refetch; any stale cached pay values in an open tab vanish on reload | code review; **ASSUMPTION**: no persisted query cache (none found) |
| Expense form (driver) | insert with `driver_id` null | the trigger stamps ownership | SQL-verified |
| Expense edit of pre-00B rows by drivers | allowed while assigned | **now admin-only** (deliberate; owner decision §15-B4) | SQL-verified |
| Invoicing (`billableExpenses`, invoice pack) | reads `expenses` and receipts as admin or service_role | unchanged | invoice lifecycle SQL suite passes |
| Hard delete of a driver with claimed expenses | n/a | blocked by FK `ON DELETE RESTRICT` (financial provenance) | **ASSUMPTION**: drivers are archived, not deleted |

## 6. Staging reconciliation proposal (not applied)

### Verified differences (read-only ledger plus schema comparison, 18 Dec 2026)
1. **Missing on staging:** `20261204225510_manual_job_creation_gates`. The policy `jobs_require_complete_booking` is ABSENT, but every column, table and function it references exists on staging.
   - Two other repo versions (`20261121170000`, `20261121170100`) only *appear* missing. They are recorded on staging as bare slugs `vehicle_catalogue_images` / `job_catalogue_image_matching` with rewritten versions, and the objects exist (VERIFIED).
2. **Staging-only `20261216161000 invoice_email_outbox`.**
   - **Provenance verified:** it comes from commit `91956bda` (branch `fix/invoice-email-outbox`, also on `deploy-preview/staging` and `claude/brave-darwin-29g3sd`). It is not on `main` and not in production.
   - Applying that file to a scratch DB gives **identical md5 fingerprints** to staging for all 6 functions, the column list and the index definitions.
   - The ledger row has no statements recorded.
3. **Other staging-only ledger rows**, all documented reconciliation entries:
   - `reconstructed_baseline_driver_profiles`, `reconstructed_baseline_invoices`, `staging_sync_add_missing_jobs_driver_id`, `validate_staging_driver_profiles_user_id_fkey`
   - the three `staging_only_*` rows (files in `supabase/staging-reconcile/`)
   - 70 repo migrations are matched by name prefix, which is expected for the rebuilt history.
4. **Advisor (staging only):** `pg_net` is installed in `public` (WARN), and `invoice_email_outbox` has RLS with no policies (INFO; the table is service-role only and has no anon/authenticated grants). This is consistent with the outbox design.

### Dependency ordering
The gates migration (`20261204`) does not depend on the outbox (`20261216`), and the outbox does not depend on the gates. I applied the outbox on a DB that already had the gates and it succeeded; the gates' references exist on staging. Out-of-order application is therefore safe at schema level. **ASSUMPTION:** no data-level conflict, since the gates policy applies only to future authenticated INSERTs.

### Proposed remediation (needs approval, then in this order)
1. Take an encrypted staging backup (`scripts/free-tier/backup-staging.mjs`), restore it into a disposable DB, and record the checksum and restore evidence. Export Storage objects separately.
2. Decide the outbox's fate (owner): **(a)** land `fix/invoice-email-outbox` on `main` through its own reviewed PR, so the repo gains the migration file and the staging row becomes legitimate; or **(b)** revert it on staging with its `.down.sql` from that branch. Do **not** fabricate a repo file or delete the ledger row.
3. Apply `20261204225510` with `scripts/sync-staging-migrations.sh --apply` (`STAGING_BACKUP_VERIFIED=YES`, `AXENTRA_STAGING_WRITE_APPROVAL=mfedxybzajdgavzmajkl`).
4. Only after that, apply the two 00B migrations to staging the same way, then run real Auth, PostgREST and Storage tests with synthetic accounts.

### Verification queries
- `SELECT policyname FROM pg_policies WHERE tablename='jobs' AND policyname='jobs_require_complete_booking';` should return 1 row.
- The outbox fingerprint query in §2 (function md5s) should stay identical.
- The ledger comparison query (repo VALUES list vs `schema_migrations` with name-prefix matching) should report `repo_missing_on_staging` empty.
- After 00B:
  - `SELECT count(*) FROM driver_profiles WHERE pay_rate IS NOT NULL OR pay_basis IS NOT NULL OR payout_terms IS NOT NULL` = 0.
  - `SELECT count(*) FROM driver_pay.legacy_pay_terms` = the pre-migration count of profiles with any legacy value. Capture that count before applying.

### Regressions to watch
- **Gates:** manual job creation through the UI must send a complete booking, and the CSV/import paths must use the service role (as documented in the migration).
- **00B:** legacy expense edits by drivers; the Lovable dev preview (§1).

### Rollback / containment
- Each migration has a `.down.sql`. For 00B, apply F-01's down first, then N-01's. Both are rehearsed in `driver_pay_00b_rollback.sql`.
- Containment without rollback: revoke EXECUTE on the new RPCs and keep the data in `driver_pay`.
- Full restore: use the step-1 backup.

## 7. Updated database architecture (RECOMMENDATION for Batch 01; only the items marked built exist)
- **Schema `driver_pay`** (built), not an API schema. Access only through `public.driver_pay_*` RPCs that use the `driver_pay.require_permission` pattern (built).
- **Built:** `audit_events`, `legacy_pay_terms`, `expense_ownership_events`.
- **Proposed tables:**
  - `agreements`, `agreement_versions` (immutable; `effective_from`; components as validated JSON; validator rejects ambiguous or conflicting precedence, stacking, rounding or partial-day rules)
  - `job_segments`, `segment_assignments` (rate lock)
  - `work_records`, `evidence_approvals`, `earning_lines` (numeric(14,4), `calc_engine_version`, input snapshot), `adjustments` (bonuses, approved corrections)
  - `settlement_periods` (Europe/London; weekly Mon–Sun and calendar-month), `settlements`, `settlement_lines`
  - `payments` (unique external reference plus `client_request_id` idempotency), `payment_allocations`
  - `statements` (stored PDF in a private bucket), `statement_deliveries`, `scheduled_communications` (disabled)
- **Calculation authority:** a deterministic PL/pgSQL engine using `numeric` only, versioned. TypeScript preview runs the same shared golden vectors in Vitest and SQL, so drift fails CI; TypeScript is never the source of truth.

## 8. Authoritative evidence approval design

### Observed lifecycle (VERIFIED from the baseline)
- `jobs.current_run_id` is NOT NULL. Inspections, photos, evidence items and aborts carry `run_id`.
- `submit_inspection` is run-scoped and idempotent on `submission_session_id`, covering offline and retried submissions.
- `complete_job` is admin-only from `pod_ready` / `delivery_complete` and logs `job_completed`, but **does not bind run, driver or evidence**.
- `super_admin_override_job_status` can set `completed` without review; it is logged in `job_status_overrides`.
- `reopen_job` archives evidence and issues a new `current_run_id`.
- `create_abort_replacement_job` creates a new job linked by `rebooked_from_job_id`.
- **There is no assignment history table** (`jobs.driver_id` is overwritten) and **no segment model**.

### Design (RECOMMENDATION)
- **Segments.** A `job_segment` is a run-scoped leg with its own driver, planned road miles between its own from/to addresses, and the agreement version locked at assignment. Each run gets one segment by default; split jobs get N segments with an admin-entered exchange address. This is created by RPC or trigger on assignment, without rewriting the job lifecycle.
- **Only authoritative payable event:** `driver_pay_approve_segment_evidence(segment_id, evidence_fingerprint)`.
  - Admin or super-admin only.
  - Requires segment `performed` and the job's `current_run_id = segment.run_id`.
  - Records approver, time, and a fingerprint of the inspection, photo and signature ids of that run.
  - `complete_job` may call it for a single-segment run. **A status override, a completed status, or an assignment on its own never creates a payable.**
- **States:** assigned (no liability) → performed (internal pending earning) → evidence_approved (payable) → in a draft settlement → approved settlement → paid.
- **Reopen, rebook and late evidence:**
  - Approvals for a superseded run are marked superseded. If they are already in an approved settlement, a compensating adjustment is raised instead of rewriting history.
  - Evidence arriving after approval with a changed fingerprint raises an Attention exception.

## 9. Permission matrix (`driver_pay.*`)
| Permission | driver | client | admin | super_admin |
|---|---|---|---|---|
| `driver_pay.legacy_terms.view` (built) | ✗ | ✗ | ✓ (own organisation) | ✓ (all, inherited) |
| `driver_pay.legacy_terms.manage` (built) | ✗ | ✗ | ✓ | ✓ |
| `driver_pay.audit.view` (built) | ✗ | ✗ | ✗ (an allow-override is refused) | ✓ exclusive |
| Proposed: `agreements.view/manage`, `earnings.view`, `evidence.approve`, `settlements.prepare/approve`, `payments.record/reverse`, `statements.preview/send` | ✗ | ✗ | ✓ | ✓ |
| Proposed: `governance.second_approval.configure`, `retention.legal_hold` | ✗ | ✗ | ✗ | ✓ |

Enforcement is backend-only: the RPCs re-check role ∈ {admin, super_admin}, so a mis-granted override cannot reach drivers or clients. An explicit deny-override beats the admin template (VERIFIED). Second approval is prepared as configuration only and is not mandatory.

## 10. Verified testing results
| Command | Result |
|---|---|
| `npm ci` (lockfile, Node 22.23.5, npm 10.9.9) | ✅ (VERIFIED) |
| `npm run typecheck` | ✅ baseline and branch |
| `npm test` | ✅ baseline 257 files / 2553 tests → branch **259 / 2574** |
| `npm run build` (typecheck + vite production build) | ✅ |
| ESLint, whole repo | HEAD 292 errors / 38 warnings → branch **291 / 38** (no new findings; one `as any` removed). The two `any` errors in `DriverProfileDetail.tsx` predate this change. |
| `node scripts/env-guard/target-guard.mjs --self-test` | ✅ 21 cases |
| `bash scripts/free-tier/rehearse-baseline-local.sh` (fresh postgres:17 + platform shim + marker + verified production baseline + replay of 7 post-baseline migrations including both 00B migrations + verify-local-db + all SQL scenarios) | ✅ REHEARSAL PASS: invoice lifecycle, portal, bank details, attention scope, deferred correction, manual booking gates, **00B security**, **00B rollback and re-apply**, abort workflow, Digital ID v2 |
| `local-backup-restore-probe.sh` | ✅ synthetic local round trip (hosted staging backup **not** verified) |
| Mutation check: the 00B SQL suite with the ownership trigger or the driver-profile guard removed | ❌ fails as intended (the tests detect the regression) |
| `release-validation --fast` plus suites 06, 11, 16 | 01–05 and 10 PASS. **WARNING** 06: 10 edge functions without auth checks (pre-existing; untouched). **WARNING** 11: npm audit 4 critical / 11 high (pre-existing; dependencies unchanged as instructed). **WARNING** 16: lint backlog. 12–15 NOT_EXECUTED (need a live hosted environment). |

### Not done (no false passes)
- Real Auth, PostgREST and Storage HTTP tests with synthetic accounts: not executed. These SQL tests simulate roles through `SET ROLE` and JWT claims and do not prove the HTTP and Storage layers.
- Browser QA of the wizard, driver detail and profitability screens: not executed.
- Lovable preview behaviour: unknown.
- Supabase CLI `db start` path: not run (no CLI here). Plain postgres:17 plus the repo shim was used instead, as in `rehearse-baseline-local.sh`. CI uses the real CLI.

## 11. Migration and rollback plans
**Order (each step gated on the previous one passing):**
1. Local disposable DB (done).
2. CI `free-tier-db` on a PR.
3. Staging, after the backup and the §6 reconciliation, with approval.
4. Production through `production-release.yml`, with approval.

**Before production:**
- Record `count(*)` of driver profiles with any legacy value and compare it with `driver_pay.legacy_pay_terms` afterwards.
- Release the frontend in the same release: the old frontend reading pay columns still works but shows "unknown" costs, and the old wizard writing a non-empty `payout_terms` would be rejected.

**Rollback:**
- Apply F-01's `.down.sql`, then N-01's `.down.sql`. This restores the previous rules **exactly, including the vulnerabilities**, and copies terms back to `driver_profiles`.
- Data and audit records are kept. The drop-columns phase is a later, separately approved migration.

## 12. Updated decision log
| ID | Decision |
|---|---|
| 00B-D1 | Sensitive financial data goes in the private schema `driver_pay`, reached only through audited SECURITY DEFINER RPCs (callers have no privilege). Helper RLS functions stay in `public`, matching existing patterns. |
| 00B-D2 | Legacy terms are relocated (copy, clear, CHECK-pinned) rather than column-revoked. Column-level grants would break `select('*')` in five screens and silently omit future columns. |
| 00B-D3 | Legacy terms are never "verified". The only states are `unverified_legacy` and `admin_entered_unverified`. Batch 01 agreements are separate and require explicit admin creation. |
| 00B-D4 | Rate and basis must be set together (an ambiguous rate is rejected). |
| 00B-D5 | Pre-00B expenses stay `legacy_unattributed`, with no inference from assignment. Reads keep the old rule; edits are admin-only until an admin attributes them. |
| 00B-D6 | An admin expense without a claimant is a company operational cost; `driver_personal` requires a claimant. |
| 00B-D7 | The dev server refuses production unless `AXENTRA_ALLOW_PRODUCTION_DEV` is set to the production ref. Builds, previews and production release are unchanged. |
| 00B-D8 | Database identity is proven by a positive marker (staging: existing; local: new). Production should get its own marker (§15-B5). |
| D02, D03, D06, D08 | Adopted as specified for Batch 01 planning (§7, §14). |

## 13. Business requirement and test traceability
| Requirement | Implementation | Evidence |
|---|---|---|
| Driver cannot read pay rates | relocation, NULL-pinned CHECK, `driver_pay` no grants, RPC role check | `driver_pay_00b_security.sql` (driver/customer/anon sections) |
| Driver cannot modify rate, basis, terms, bank_captured, employment_type | CHECK plus guard trigger | same, update and insert cases |
| Driver self-service preserved | guard limited to financial fields | phone/emergency-contact update and self-insert pass |
| Cross-org and inactive refusal | `require_permission`, org filter | admin B, suspended admin, customer cases |
| Legacy values unverified | import status | import re-run block |
| Append-only, super-admin audit | triggers, RPC | tamper and override cases |
| Claimant spoofing blocked | `enforce_expense_ownership` | spoof cases |
| Ownership survives reassignment | read/modify helpers | reassignment block |
| No backfill | default `legacy_unattributed` | assert in reassignment block |
| Admin on behalf, attributed and audited | trigger plus events | admin block |
| No duplicate reimbursement for company-funded costs | `admin_company_cost` with no claimant; funding is admin-only | admin block |
| Env fails closed (N-02) | guard, dev check, network guard, seed and CLI wrappers | `n02-environment-guard.test.ts`, self-test, live refusals |
| Rollback safety | down files | `driver_pay_00b_rollback.sql` |

## 14. Revised Batch 01 implementation proposal (do not start without approval)
1. **Agreements:** schema plus validator (reject ambiguity). RPCs to create and version agreements. Segment model with a default single segment per run. Assignment rate lock and audited rebinding before work starts.
2. **Calculation engine:** PL/pgSQL using numeric. Golden vectors shared with a TypeScript preview. Covers per-mile/job/day/hour, retainer, hybrid, bands, minimums, daily guarantee (one base day payment per eligible day), waiting time, abort, weekend/bank-holiday uplifts, overnight, urgent, repositioning (separate) and adjustments.
3. **Evidence approval RPC** and earnings ledger (pending → payable).
4. **Settlement periods** using Europe/London DST-safe boundaries; draft generation only; late expenses go to the next period; compensating entries.
5. **Reimbursement approval** of expenses: claimant plus `driver_personal` only, explicit admin approval.
6. **Control Centre workspace** (admin/super-admin) with an internal job-cost summary showing planned vs odometer miles. Monitoring-only columns are excluded from statements.

Payments, allocations, statements and PDF/Send follow in Batch 02. Each step is gated on SQL, RLS and HTTP tests.

## 15. Remaining blockers requiring owner approval
- **B1.** Approve the staging backup plus the reconciliation steps in §6, including the decision on the outbox: land it through a PR or revert it on staging.
- **B2.** Lovable/dev preview: confirm how Lovable runs the app. Then either set `AXENTRA_ALLOW_PRODUCTION_DEV=lynkvfduzqdyvlzgriyh` there (an explicit acknowledgement) or accept a local/staging target.
- **B3.** Approve applying the 00B migrations to staging, then run real Auth/PostgREST/Storage tests with synthetic accounts. This needs synthetic staging users and `STAGING_DB_URL` on a trusted machine.
- **B4.** Accept that drivers can no longer edit pre-00B (unattributed) expenses, or provide an attribution review process.
- **B5.** Approve a production identity marker (`COMMENT ON DATABASE postgres IS 'axentra-production:lynkvfduzqdyvlzgriyh'`). This is a production write.
- **B6.** Pre-existing security items outside 00B scope:
  - leaked-password protection is off (both projects)
  - schema-wide `anon`/`authenticated` TRUNCATE grants on public tables
  - 4 critical / 11 high npm advisories
  - 10 unauthenticated edge-function proxies flagged by suite 06
  - `pg_net` in `public` on staging
- **B7.** Confirm that drivers are never hard-deleted while they have claimed expenses (FK RESTRICT).

Batch 00B stops here. Batch 01 has not been started.

---

## 16. Post-approval execution log (18 Dec 2026, owner: "Confirm and approve everything")

All items below are VERIFIED unless marked otherwise.

| Item | Action taken | Evidence | Rollback |
|---|---|---|---|
| B5 production identity marker | Set the production database comment to `axentra-production:lynkvfduzqdyvlzgriyh`. This is the **only** production write. | Read back from production: comment = marker | `COMMENT ON DATABASE postgres IS 'default administrative connection database';` |
| B5 follow-up | `target-guard.mjs` (`--verify-live`) and `mark-local-disposable.sh` now refuse any database carrying a production marker, whatever its URL says | self-test 23/23; live check on a local DB labelled as production: `REFUSED [local]: connected database is marked as PRODUCTION` (exit 2) | revert commit |
| B1 / §6 step 3: staging `20261204225510_manual_job_creation_gates` | Applied in one transaction, guarded by the staging marker, and recorded in the history under the repo version, as `sync-staging-migrations.sh` does | `jobs_require_complete_booking` present; history 134 → 135 | `DROP POLICY jobs_require_complete_booking ON public.jobs;` plus delete the history row |
| B3: staging N-01 `20261218100000` | Applied the same way | history 136; `driver_pay.legacy_pay_terms` exists; guard trigger present; 0 legacy values on staging, so nothing was moved | `supabase/rollback/…100000….down.sql` (after F-01's down) |
| B3: staging F-01 `20261218100100` | Applied the same way, with the file text verbatim | history 137; both expense triggers present | `supabase/rollback/…100100….down.sql` |
| Function parity | All 14 Batch 00B functions on staging match the repo-applied local database exactly (md5 of `pg_get_functiondef`). The first N-01 paste had stripped comments; those 4 functions were re-created verbatim. | md5 lists identical | n/a |
| B3: staging behaviour tests | Ran the N-01 and F-01 sections of `driver_pay_00b_security.sql` on staging. Synthetic identities only; one transaction, forcibly rolled back; refused unless assertions are enabled and the staging marker is present. | ended at the deliberate `ALL_00B_ASSERTIONS_PASSED_ON_STAGING (rolled back)` error; afterwards 0 synthetic organisations, users, expenses or audit rows; jobs 28 and driver profiles 4, unchanged | n/a (nothing persisted) |
| Staging advisors | No new ERROR. New WARNINGs are only the expected "authenticated can execute SECURITY DEFINER" lint for the 7 new caller-checked functions (38 → 45). | `get_advisors` | n/a |
| B4 | **Accepted by owner:** pre-00B (`legacy_unattributed`) expenses are admin-edit-only until attributed | decision 00B-D5 | n/a |
| B7 | **Accepted by owner:** drivers are archived, not hard-deleted (FK RESTRICT stays) | decision | n/a |

### Deviations from the §6 plan
- **Backup substitution.** The full encrypted backup (`backup-staging.mjs`) could not run in this session: it has no `STAGING_DB_URL` and no age recipient key. Before any write, I confirmed the affected data on staging was empty or trivial: 4 driver profiles with no legacy pay values, 0 expenses, 0 receipt files. I took a metadata snapshot instead (all affected policies, grants, function md5s, constraints and expense columns), and every change has a rehearsed `.down.sql`. **A full encrypted staging backup is still recommended** before the next staging change that touches real data.
- Applied through the Supabase connection (same SQL, same history row format as the sync script), not via `scripts/sync-staging-migrations.sh`, which needs a direct DB URL.
- The staging test omitted the `\ir` migration re-run block, which is psql-only. That block passes in the local rehearsal.

### Still open (approval given, but a choice or access is needed)
- **Outbox (B1): RESOLVED, no action needed.** The outbox reached `main` in #218 (`89c0c519`, 18 Dec 2026, after the §6 analysis was taken from an older HEAD). The repo migration `20261216161000_invoice_email_outbox.sql` is byte-identical to the branch file fingerprinted against staging, and production's history now also records `20261216161000` (read-only check). The staging row is therefore legitimate. Draft PR #213 (`fix/invoice-email-outbox`) is superseded; the owner may close it. This branch merges cleanly with current `main`.
- **Lovable dev preview (B2): RESOLVED.** The owner no longer uses Lovable for this project, so no Lovable setting is needed. The only automated dev-server user is `.github/workflows/retina-brand-qa.yml`, which runs `npm run dev` against `http://fake-supabase.test`. The dev-server check would have refused it (reproduced locally), so reserved never-resolvable hosts (`.test`, `.invalid`, `.example`, `.localhost`) are now accepted as kind `fixture`, with secret keys still refused. Verified: the fixture server answers HTTP 200 and the committed production `.env` is still refused. Vercel previews and production use `vite build` (unchanged build check).
- **B6 pre-existing items:** see §17.
- **Production rollout** of the three migrations was not requested in B1–B7 and was not done. It goes through `production-release.yml` after merge.
- The real HTTP / Storage / Auth tests (actual sign-ins) are still UNTESTED. The staging tests are database-level, simulating roles.

## 17. B6: pre-existing security items (owner: "Skip and Continue", 18 Dec 2026)

| Item | Finding | Action | Evidence |
|---|---|---|---|
| Edge functions flagged by suite 06 (10) | **False positive.** 7 (address-autocomplete, address-validate, business-search, maps-directions, place-details, postcode-lookup, vehicle-lookup) call `checkStaff(req)` (getClaims + `user_profiles` role/status) before any paid API call, and are IP rate-limited. 2 (promote-admin, google-sheets-sync) are retired stubs returning 410 with no data access. `request-password-reset` is intentionally public: enumeration-safe and 5/min/IP. | Suite 06 now recognises the staff gate only when its result is acted on, retired stubs only when they reach nothing, and public endpoints only from an explicit, rate-limited list. Privileged functions still fail unless they authenticate. No function code changed and nothing deployed. | `src/test/release-validation-edge-authz.test.ts`; suite 06: 25/25 PASS |
| Broad TRUNCATE/TRIGGER/REFERENCES grants | Production: anon 28–33, authenticated 33–40 tables per privilege. Staging: 24–36. Not used by the app or PostgREST; TRUNCATE bypasses RLS. | Migration `20261218100200_restrict_api_role_table_ddl_privileges` (+ exact rollback from a record in `axentra_private`; default privileges for future tables). **Applied to staging:** 183 grants recorded, 0 remaining, SELECT/DML intact, history 138. **Production:** via the release workflow after merge. | `supabase/tests/api_role_ddl_privileges.sql` PASS locally (revoke, defaults, TRUNCATE refused, exact restore, re-apply) |
| npm advisories (4 critical, 11 high, 36 total) | | `npm audit fix` (lockfile only, 51 patch/minor bumps, package.json unchanged): **36 → 15** (critical 3, high 1). | `npm ci`, typecheck, 262 files / 2,612 tests, build, lint 291/38 (unchanged) |
| Remaining advisories | vite (→8), vitest (→5, includes tinypool), react-router-dom (→7, open redirect via backslash in `<Link>`/`useNavigate`). Vite and Vitest are dev/test tooling; react-router is runtime. | **Not done:** each needs a major upgrade, a separate reviewed change. | `npm audit` |
| `pg_net` in public (staging only) | Not installed in production; no repo migration installs it; unused on staging (no callers, no cron jobs, no webhooks, empty queue). The scheduler deliberately avoids pg_net (broadly readable tables). | **Dropped on staging**, restoring parity with production and the repo. Undo: `CREATE EXTENSION pg_net;`. | Afterwards: pg_net 0, `net` schema gone, pg_cron/http and the 1 cron job intact |
| Leaked-password protection (both projects) | | **Not changed.** The Management API rejected this session's credentials, so this is the owner's dashboard step: Authentication → Sign In / Providers → Email → "Prevent use of leaked passwords". **ASSUMPTION:** Supabase offers this on Pro plans and above. | n/a |

### Other findings while doing this
- `main` gained `20261218020000_invoice_email_worker_schedule` (pg_cron + http). It is in production's history and **not in staging's**; per its rollout notes, staging keeps its own identity-guarded job. Not changed.
- **Full fresh local rehearsal: PASS (VERIFIED), including `20261218020000`.** The owner allowed `apt.postgresql.org` and `deb.debian.org` for this environment. The rehearsal then ran on a throwaway postgres:17 container (host network, loopback only) with `postgresql-17-cron` and `postgresql-17-http` installed, using the proxy CA bundle (TLS verification kept on) and `shared_preload_libraries=pg_cron`, followed by every step of `rehearse-baseline-local.sh` after its `docker run`: production baseline restored; 10 post-baseline migrations replayed (including `20261218020000`, both 00B migrations and `20261218100200`); `verify-local-db` passed; every SQL scenario passed; REHEARSAL PASS. `rehearse-baseline-local.sh` itself still uses plain postgres:17 and so cannot replay pg_cron migrations without these manual steps.
