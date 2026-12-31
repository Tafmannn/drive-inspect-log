# Current state

Checked 31 December 2026 at commit `80c8d7f` (`main`). For what is deployed, see [RELEASE_STATUS](RELEASE_STATUS.md).

"TESTED" means the automated tests for that area passed at this commit. It does **not** mean a person used it on a real
phone or that a provider (email, DVLA, Google) answered. Nothing below was exercised by hand in production.

| Area | Status | Code | More |
|---|---|---|---|
| Bookings, assignment, job workspace | TESTED | `features/jobs`, `features/control` | `docs/JOB-WORKSPACE-V2-DVLA-COMPLIANCE.md` |
| Collection and delivery inspections, damage, signatures | TESTED | `pages/InspectionFlow.tsx`, `features/inspection`, `features/damage` | `docs/damage-inspection-v2` |
| Offline capture and upload queues | TESTED; a real iPhone is still needed | `lib/submitQueue.ts`, `lib/pendingUploads.ts`, `lib/evidence` | `docs/security/HARDENING-2026-11-20.md` |
| Proof of delivery and collection PDFs | TESTED | `lib/podPdf.ts`, `lib/podReportModel.ts` | |
| Abort and £0 cancellation | TESTED | `features/abort` | `docs/abort-workflow.md`, `docs/job-cancellation.md` |
| Expenses, invoicing, credit notes, accounts and Xero files | TESTED | `features/invoicing`, `features/accounts` | `docs/invoicing-and-accounts.md` |
| Driver pay, settlements, statements | TESTED | `features/driver-pay` | `docs/driver-pay` |
| Client portal | TESTED | `features/portal` | `docs/ui-v2/portal-v3` |
| MOT and vehicle compliance, DVLA and DVSA | TESTED; providers not called | `features/control`, `functions/vehicle-lookup` | `docs/mot-compliance-v2`, `docs/dvsa-mot-integration.md` |
| Digital driver ID | TESTED (SQL); whether V2 is switched on is UNVERIFIED | `features/driver` | `docs/free-tier-staging.md` |
| Attention Center, System health | TESTED | `features/attention`, `features/health` | `docs/admin-home` |
| Return and exchange jobs | UNVERIFIED: only a sample badge in the badge gallery was found, no separate workflow | `features/badge-review` | |
| Google Drive filing, scheduled reports, SaaS for other companies | PROPOSED: not built | | [FUTURE_INTEGRATIONS](FUTURE_INTEGRATIONS.md) |

## Test baseline

Run on Linux with the setup changes in place.

| Check | Result |
|---|---|
| Types, production build | Pass |
| Vitest | All pass: 4,503 tests before this setup, 4,518 with the 15 it adds |
| ESLint | 0 errors, 25 warnings |
| SQL scenarios on a throwaway Postgres 17.6 | Pass: baseline plus 62 newer migrations, then every scenario |
| Release validation | Seven static suites pass. Suite 01 warns, and the four live suites did not run, because no staging credentials are set |
| Browser | 22 routes render; `portal.cjs` and `damage.cjs` pass; `acceptance.cjs` fails ([KI-5](KNOWN_ISSUES.md)) |
| Real sign-in on the local stack | Driver, admin and owner pass; the driver sees only their own job and is kept out of finance |
