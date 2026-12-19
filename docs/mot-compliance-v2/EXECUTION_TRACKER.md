# MOT Compliance V2 — execution tracker

- Rule version: `mot-v2.2026-12-19`
- Branch: `claude/kind-hawking-clw8jj`. This branch does not deploy automatically.
- Production release: **done 2026-12-19 in shadow mode**, with the super admin's explicit approval (migrations, `vehicle-lookup`, merge of PR #235). Enforcement is **not** active and needs a separate approval.

| Batch | Scope | Status | Evidence |
|---|---|---|---|
| 00 | Investigation, baseline, environment identities | Done | Baseline: 280 files / 2797 tests green. Typecheck clean. Local DB restore, verify and scenarios OK. Prod `lynkvfduzqdyvlzgriyh` / staging `mfedxybzajdgavzmajkl` verified via `list_projects`. |
| 01 | Regulatory matrix + pure engine | Done | `REGULATORY_RULES_MATRIX.md`, `_shared/motComplianceEngine.ts`, `src/test/mot-compliance-engine.test.ts` |
| 02 | Evidence persistence (append-only, 24h reliance, failed attempts separate) | Done | `_shared/motEvidence.ts`, `vehicle-lookup/index.ts`, `src/test/mot-evidence.test.ts` |
| 03 | Backend enforcement (gate trigger, decision, resolution, audit, alerts, cron) | Done locally | `supabase/migrations/20261219120000_mot_compliance_v2.sql`, `supabase/tests/mot_compliance_v2.sql` (ALL CHECKS PASSED on the full local CI path) |
| 04 | UI: shared view model, lookup card, admin panel + resolve dialog, driver banner, friendly gate errors | Done | `features/jobs/lib/motView.ts`, `JobMotCompliancePanel.tsx`, `DriverMotBanner.tsx`, `lib/motErrors.ts`, `src/test/mot-compliance-ui.test.tsx` |
| 05 | Offline labelling, Attention Center alerts | Done | `deriveMotComplianceExceptions`, `src/test/mot-attention.test.ts` |
| 06 | Reconciliation dry run | Done on staging | 18 active staging jobs, all `review_required` / `NO_LOOKUP` (no evidence recorded yet, as expected). Read-only. |
| 07 | Validation | Done locally | vitest 284 files / 2863 tests green. Typecheck clean. Build OK. No new lint errors in touched files. `deno check` passes on shared modules and `vehicle-lookup` (remote std stubbed). |
| Staging | Apply migration + deploy `vehicle-lookup` + enforce smoke + rollback check | Done | Ledger `20261219120000`, `20261219120100` (search_path fix for 2 immutable helpers, from the advisor) and `20261219120200` (review fixes). Mode shadow, 2 triggers, cron job, 4 policies present. Rolled-back smoke: enforce blocked a driver assignment with `MOT_COMPLIANCE_BLOCKED`; shadow allowed it and wrote 1 `gate_would_block` alert; nothing persisted afterwards. `vehicle-lookup` v19 deployed (with the review fixes); an unauthenticated call returns 401 `UNAUTHENTICATED`. A signed-in driver is refused the reconciliation report (rolled back). |
| 08 | Review, PR, readiness report, production release | Done (shadow) | Code review: 9 findings, all fixed and tested (`20261219120200`). `PRODUCTION_READINESS_REPORT.md`. Production compatibility checked read-only. |

## Decisions recorded
1. `jobs.mot_use_category` defaults to `standard`. DVLA and DVSA cannot see taxi, ambulance or 9+ seat use, so any other value forces admin review of an automatic exemption.
2. Jurisdiction is not always knowable. The GB 3-year first-test rule is applied everywhere because it is never more lenient than NI's 4-year car rule (`CONSERVATIVE_GB_RULE`, informational).
3. DVLA VES has no `markedAsScrapped` field. The existing check is kept but cannot fire from VES today.
4. Collection and delivery are never blocked, so condition evidence is always captured. A vehicle that is not cleared raises critical `collection_hold` / `delivery_during_hold` alerts. The job is never marked completed or aborted by this.
5. The gate starts in **shadow** mode, which records `gate_would_block` alerts and blocks nothing. Enforce mode needs a separately approved `MOT_COMPLIANCE_V2_MODE = "enforce"`.
6. In enforce mode, dispatching or assigning needs evidence under 24 hours old. Every path is gated, including Sheets sync and bulk updates. Admins run "Check vehicle" on the job first.
7. Drivers can look up only registrations on their own active jobs (`NOT_ASSIGNED_VEHICLE`). They receive only operational status.
8. MOT administrative data is not added to POD documents.

## Open items
- No authenticated end-to-end lookup on staging: no staging test user credentials were available, and none were invented.
- Fixed during staging: driver `jobCompliance` now carries `audience: "driver"`. Without it, drivers saw admin labels.
- Production release done in shadow mode (see `PRODUCTION_READINESS_REPORT.md` section 7). Enforce activation: **awaiting a separate super admin approval** after the shadow period.
- Production DVSA/DVLA secrets were not inspected; the first real lookup will show whether DVSA is configured (`PROVIDER_NOT_CONFIGURED` otherwise).
