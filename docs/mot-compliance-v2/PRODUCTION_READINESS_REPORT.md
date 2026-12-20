# MOT Compliance V2: production readiness report

- Date: 19 December 2026
- Rule version: `mot-v2.2026-12-19`
- Branch: `claude/kind-hawking-clw8jj`. It does not deploy automatically.
- **Status: ready for super admin review. Nothing has been released to production.**

## 1. What this release does

- **One MOT decision, in one place.** A pure engine (`supabase/functions/_shared/motComplianceEngine.ts`) decides whether a vehicle is valid, exempt, expired, needs review or is blocked. The `vehicle-lookup` Edge Function runs it at server time and stores the result. The browser only shows it.
- **Evidence that cannot be rewritten.** Each check is appended to `vehicle_mot_evidence` (per organisation and registration). Rows cannot be updated or deleted.
  - Evidence is relied on for at most 24 hours, and never past legal MOT cover.
  - A failed refresh is logged separately and never resets the timestamp.
  - Adverse evidence wins over positive evidence.
  - DVLA-only evidence never overrides recent adverse DVSA evidence.
- **Enforced in the database for every path.** A trigger on `jobs` gates driver assignment, dispatch, movement (`in_transit`, or reaching `delivery_in_progress` without a recorded collection) and changes of vehicle or dates on a dispatched job. Collection is recorded, never refused, so the condition evidence reaches the server: an unresolved decision at `pickup_complete` raises a critical `collection_hold` alert and the driver sees "Do not drive — contact admin". Reaching the delivery inspection while a hold is open raises a critical `delivery_during_hold` alert (`20261219130000`). This covers the app, bulk updates, Sheets sync and direct API calls, for every role.
  - Drafts always save.
  - Collection and delivery are never blocked, so condition evidence is always captured. Instead they raise critical admin alerts.
  - Jobs are never completed or aborted by this system.
- **Admin review with evidence.** Admins and super admins resolve *review* reasons with a document type, a reference, a reason and an inclusive cover date. Drivers cannot.
  - Expired, not valid, dangerous-defect, scrapped, first-MOT-deadline and stale-evidence states cannot be overridden.
  - Resolutions and revocations are audited with server time, actor role and rule version.
- **Role-filtered visibility.** Drivers get operational status only ("Do not drive — contact admin"), enforced by the backend. Admins see the full evidence.
  - Drivers can only look up vehicles on their own active jobs.
- **Alerts.** A daily `pg_cron` job raises deduplicated alerts in the Attention Center:
  - cover ending at 30, 7 and 1 days;
  - jobs blocked or needing review;
  - gate would-block events;
  - collection or delivery holds.
  
  Alerts are superseded automatically when the situation changes.
- **Approved wording:** "Exempt — MOT not yet required".
- **POD documents are unchanged.** No MOT administrative data was added.

## 2. Release mode

The gate ships in **shadow mode**: it records `gate_would_block` alerts and blocks nothing. Turning on enforcement means setting `app_settings.MOT_COMPLIANCE_V2_MODE = "enforce"`, which needs a **separate approval** after a shadow period.

## 3. Validation evidence

| Check | Result |
|---|---|
| Unit and UI tests (`npm test`) | 284 files, 2863 tests, all pass |
| Typecheck / build | Clean / OK |
| Lint on touched files | No new errors compared with `main` |
| `deno check` (shared modules and `vehicle-lookup`) | Pass (remote std import stubbed; deno.land is blocked here) |
| Local DB: full scenario suite (`scripts/free-tier/run-local-scenarios.sh`) | All pass, including `MOT COMPLIANCE V2: ALL CHECKS PASSED` |
| Staging migrations | `20261219120000`, `20261219120100`, `20261219120200` applied, ledger matches the repo |
| Staging smoke (rolled back) | Enforce mode blocked a driver assignment with `MOT_COMPLIANCE_BLOCKED`. Shadow mode allowed it and wrote one alert. Nothing persisted. |
| Staging report access (rolled back) | A signed-in driver is refused `MOT_REPORT_ADMIN_ONLY` |
| Staging reconciliation (read-only) | 18 active jobs, all `review_required / NO_LOOKUP`: no checks recorded yet, as expected |
| Staging `vehicle-lookup` v19 | Boots; an unauthenticated call returns 401 `UNAUTHENTICATED` |
| Staging security advisors | Only expected warnings: 6 SECURITY DEFINER RPCs callable by `authenticated`. Each checks role and org internally. |
| Production compatibility (read-only) | Required helpers, `auth.role()` and `pg_cron` all present. Production migration tip `20261219110000` matches staging before this release. 3 active jobs. |

### Independent review (Batch 08)
An automated code review found 9 defects. All were confirmed, fixed and covered by tests:

1. **(Security)** Any signed-in user could read every organisation's active jobs through the reconciliation report. Inside SECURITY DEFINER, `current_user` is always the owner, so the trusted-caller check always passed. Fixed in `20261219120200`, with a SQL test.
2. A DVSA "not found" result was discarded for a missing timestamp, so older positive evidence could be used instead. Now it is recorded as evidence.
3. UK cars whose origin could not be confirmed (DVLA down) could get an unresolvable block from the import manufacture clock. Now this is a resolvable admin review.
4. DVLA-only evidence gave a plain "allowed" and could replace adverse DVSA evidence. Now it gives "allowed with warning" and cannot replace adverse DVSA evidence (engine and SQL).
5. An alert, once resolved, could never be raised again. Dedupe now applies only to open alerts.
6. In enforce mode, admins could not record a taxi, ambulance or 9+ seat category on an assigned job. The change is now always recorded, raises an alert and gates the next movement.
7. Cached evidence kept stale "cover ending" warnings. It is now reassessed at server time.
8. Imports with a known build date used 31 December instead of the exact date. The exact date is now used.
9. The vehicle card no longer showed "Review required" while offline (a regression against `main`). Restored.

## 4. Known limitations (accepted or for decision)

- **Category default.** `jobs.mot_use_category` defaults to `standard`. DVLA and DVSA cannot see taxi, ambulance or 9+ seat use, so admins must set it. Any non-standard value forces a review of an automatic exemption.
- **Jurisdiction.** The GB 3-year first-test rule is applied everywhere, because it is never more lenient than NI's rule.
- **Scrapped marker.** DVLA VES has no `markedAsScrapped` field, so that check cannot fire today.
- **Enforce mode workflow.** Assignment and dispatch will need evidence under 24 hours old. Admins must run "Check vehicle" on the job first, and this includes Sheets-synced jobs. Plan the shadow period around this.
- **DVSA availability.**
  - If DVSA credentials are missing or DVSA is down, lookups fall back to DVLA ("allowed with warning") or to review.
  - Confirm that the DVSA secrets are set on the production `vehicle-lookup` before enforcing. Not checked here: secrets are not readable.
- **No authenticated end-to-end lookup on staging.** No staging test credentials were available, and none were invented. Coverage comes from unit tests of the evidence and redaction layers, SQL role tests and the boot check.
- **`checkStaff` refactor.** It now also records the verified caller, which affects every function that uses it. Its behaviour is unchanged and the existing gate tests pass.
- **TypeScript and SQL can briefly disagree.** For a lookup that is not tied to a job, the response can show the live DVLA result while the database decision uses older adverse DVSA evidence. Job-bound views and every gate use the database decision.

## 5. Production release plan (requires explicit super admin approval)

1. **Approve** this report and the pull request.
2. **Database.** Apply, in order, to production `lynkvfduzqdyvlzgriyh`, each with its ledger row:
   - `20261219120000_mot_compliance_v2.sql`
   - `20261219120100_mot_compliance_v2_search_path.sql`
   - `20261219120200_mot_compliance_v2_review_fixes.sql`
   
   All three are additive. Mode stays shadow, because no setting row is written.
3. **Edge Function.** Deploy `vehicle-lookup` (it bundles `_shared/motComplianceEngine.ts`, `motEvidence.ts`, `dvsaMot.ts`, `dvlaVes.ts`, `staffAuth.ts`, `staffGate.ts`, `rateLimit.ts`, `vehicleLookupCore.ts`) with `verify_jwt=false`, as today.
4. **Front end.** Merge the PR into `main`, which deploys through the normal pipeline.
5. **Verify.**
   - Ledger rows exist; there are 2 triggers on `jobs`, 1 cron job and 4 admin read policies.
   - `mot_compliance_mode()` returns `shadow`.
   - `mot_compliance_reconciliation_report()` (operator SQL) lists the active jobs.
   - An unauthenticated `vehicle-lookup` call returns 401.
6. **Shadow period.** Watch `gate_would_block` alerts and run checks on active jobs.
7. **Enforcement.** Separate approval, then `INSERT ... app_settings (MOT_COMPLIANCE_V2_MODE, '"enforce"')`.

Rollback is in `ROLLBACK.md`: set mode to shadow, then drop the triggers and cron if needed. Evidence and audit tables are never dropped or deleted.

## 6. Approval

The super admin approved the production release in shadow mode (migrations, `vehicle-lookup`, merge into `main`). Enforcement was **not** approved and stays off.

## 7. Production release record (2026-12-19)

Target verified by `list_projects` before each step: production `lynkvfduzqdyvlzgriyh` ("Vehicle App", eu-west-1).

| Step | Result |
|---|---|
| Pre-check (read-only) | Ledger tip `20261219110000`, no MOT tables, helpers and pg_cron present |
| Migrations | Applied in one transaction, guarded on the expected tip: `20261219120000`, `20261219120100`, `20261219120200` in the ledger. The final schema matches staging; it was created directly in its final form, so the transient global `dedupe_key` unique constraint never existed |
| Schema checks | 2 triggers on `jobs`, cron `mot-compliance-alerts`, 4 admin read policies, `mot_compliance_mode()` = `shadow` (no setting row), report lists the 3 active jobs |
| Function parity | All 15 MOT functions match staging; the 4 that hash differently differ only in comments and blank lines |
| `vehicle-lookup` | v169 → v170, `verify_jwt=false`, the same 9 files. Bundle hash `1e2eed57…` is identical to staging v19. Live check: no token and an invalid token both return 401 `UNAUTHENTICATED`, and CORS preflight returns 200 |
| Security advisors | Only the 6 expected `authenticated_security_definer_function_executable` warnings for the MOT RPCs, the same as staging |
| Front end | PR #235 merged into `main` (normal pipeline) |

Not done: enforcement, any change to secrets, and an authenticated end-to-end lookup in production.

## 8. Enforcement (2026-12-20)

Approved by the super admin ("do the enforcement and address everything still open").

**Gate fix first (`20261219130000_mot_compliance_v2_delivery_arrival.sql`).** Production history shows the real flow `ready_for_pickup → pickup_in_progress → pickup_complete → delivery_in_progress → pod_ready`. `delivery_in_progress` is set (best effort) when the driver opens the delivery inspection at the destination, so gating it as "movement" refused nothing useful and only hid the delivery from the status. It is now recorded, and if a collection hold is open it raises a critical `delivery_during_hold` alert at once. `in_transit`, and reaching delivery without a recorded collection, are still gated. Dispatch, driver assignment and changed-circumstance gates are unchanged. Collection stays recorded-not-refused by design (the condition evidence must reach the server); an unresolved decision at `pickup_complete` raises a critical `collection_hold` and the driver sees "Do not drive — contact admin". Local SQL test: passes with the fix and fails without it; rollback round trip passes.

| Step | Result |
|---|---|
| Staging migration | `20261219130000` applied (guarded on tip) |
| Staging authenticated end-to-end | Temporary staging admin (password generated and hashed locally, never in SQL or logs). Sign-in → `vehicle-lookup` → DVSA answered `not_found` (synthetic registration) → evidence and attempt rows recorded → job decision `VEHICLE_NOT_FOUND`. User banned and suspended afterwards |
| Staging enforce | Mode `enforce`. Via the REST API as that admin: assignment refused (`MOT_COMPLIANCE_BLOCKED`, gate `driver_assignment`); admin resolution with evidence → `allowed_with_warning`; same assignment then succeeded. Test resolution revoked and job unassigned afterwards |
| Production DVSA/DVLA | Configured: function logs `dvla=available dvsa=available`; first real evidence rows (by a super admin) are DVSA `valid` and DVSA new-vehicle `exempt`, both `allowed` |
| Production migration | `20261219130000` applied (guarded on tip). Gate and incident function definitions are byte-identical to staging |
| Production active jobs | `pickup_complete` (no check yet; its next step, the delivery inspection, is not gated), `pickup_in_progress` (allowed), `ready_for_pickup` (allowed). None stranded |
| Production mode | `MOT_COMPLIANCE_V2_MODE = "enforce"` |

**What enforcement means day to day.** Assigning a driver or dispatching needs a passing check from the last 24 hours. Opening a job runs a check automatically, so the usual fix is to open the job and retry; the refusal message now says so. A DVSA outage with no reliable evidence from the last 24 hours means "review required" (fail closed, as approved). Expired MOTs cannot be overridden.

**Back to shadow (no deploy needed):** `UPDATE public.app_settings SET value = '"shadow"' WHERE key = 'MOT_COMPLIANCE_V2_MODE';`
