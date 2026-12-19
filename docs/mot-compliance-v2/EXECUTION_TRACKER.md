# MOT Compliance V2 — execution tracker

- Rule version: `mot-v2.2026-12-19`
- Branch: `claude/kind-hawking-clw8jj`. This branch does not deploy automatically.
- Production gate: **not crossed**. No production deployment, no production DB mutation, no activation.

| Batch | Scope | Status | Evidence |
|---|---|---|---|
| 00 | Investigation, baseline, environment identities | Done | Baseline: 280 files / 2797 tests green. Typecheck clean. Local DB restore, verify and scenarios OK. Prod `lynkvfduzqdyvlzgriyh` / staging `mfedxybzajdgavzmajkl` verified via `list_projects`. |
| 01 | Regulatory matrix + pure engine | Done | `REGULATORY_RULES_MATRIX.md`, `_shared/motComplianceEngine.ts`, `src/test/mot-compliance-engine.test.ts` |
| 02 | Evidence persistence (append-only, 24h reliance, failed attempts separate) | Done | `_shared/motEvidence.ts`, `vehicle-lookup/index.ts`, `src/test/mot-evidence.test.ts` |
| 03 | Backend enforcement (gate trigger, decision, resolution, audit, alerts, cron) | Done locally | `supabase/migrations/20261219120000_mot_compliance_v2.sql`, `supabase/tests/mot_compliance_v2.sql` (ALL CHECKS PASSED on the full local CI path) |
| 04 | UI: shared view model, lookup card, admin panel + resolve dialog, driver banner, friendly gate errors | Done | `features/jobs/lib/motView.ts`, `JobMotCompliancePanel.tsx`, `DriverMotBanner.tsx`, `lib/motErrors.ts`, `src/test/mot-compliance-ui.test.tsx` |
| 05 | Offline labelling, Attention Center alerts | Done | `deriveMotComplianceExceptions`, `src/test/mot-attention.test.ts` |
| 06 | Reconciliation dry run | Function ready (`mot_compliance_reconciliation_report`, read-only) | Run on staging after apply |
| 07 | Validation | Done locally | vitest 284 files / 2856 tests green. Typecheck clean. Build OK. No new lint errors in touched files. `deno check` passes on shared modules and `vehicle-lookup` (remote std stubbed). |
| Staging | Apply migration + deploy `vehicle-lookup` + enforce smoke + rollback check | **Blocked**: Supabase MCP confirmation prompt unanswered | See Open items |
| 08 | Review, PR, readiness report | Pending staging | |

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
- Staging apply is waiting on the Supabase confirmation prompt. The statement is ready: the migration plus a ledger row at version `20261219120000`, in one transaction.
- Deploy `vehicle-lookup` to staging, smoke test enforce mode, then switch back to shadow.
- Independent review, PR, consolidated readiness report.
