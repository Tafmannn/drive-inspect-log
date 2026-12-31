# Business rules

Rules already built into Axentra, and where each is enforced. They need the owner's decision to change.
Status: IMPLEMENTED and covered by automated tests at `80c8d7f`, unless marked.

## Money

| Rule | Enforced by | Source |
|---|---|---|
| An unknown price or cost stays unknown, never £0 | Pure modules and their tests | `AGENTS.md`, `docs/abort-workflow.md` |
| A job has one live invoice; an expense is on one invoice | Database | `docs/invoicing-and-accounts.md` |
| A sent invoice can't be changed or deleted by anyone. It is cancelled by a credit note for the full amount | Database | same |
| Drafts don't count as income | `features/accounts` | same |
| The VAT setting is copied onto each invoice when created; later changes don't alter old invoices | Database | same |
| An abort is billable only after an admin approves a fee above £0. Approval is final; the owner alone can correct it, before invoicing | Database | `docs/abort-workflow.md` |
| A cancelled booking is £0. No invoice or recharged expense can attach to it | Database | `docs/job-cancellation.md` |
| A person approves driver pay. The app records payments; it doesn't send money | Database and app | `docs/driver-pay` |
| Fuel is recharged or included per client; look it up, don't assume | `lib/fuelPolicy.ts` | `axentra-offer-check` skill |

## Evidence

| Rule | Enforced by | Source |
|---|---|---|
| Submitted inspections, photos and signatures aren't edited to fix paperwork. Gaps are recorded with a reason | Database | `docs/driver-pay/BATCH-19-OVERRIDES-AND-BACK.md` |
| Unsent evidence on a phone is kept, even after cancellation or reassignment | `lib/pendingUploads.ts`, `lib/submitQueue.ts` | `docs/security/HARDENING-2026-11-20.md` |
| Delivery needs a completed collection. Only an admin completes a job | Database | migrations `20260713170000`, `20260713180000` |
| MOT problems block assignment and dispatch, never the recording of evidence | Database | `docs/mot-compliance-v2` |

## People and access

| Rule | Enforced by | Source |
|---|---|---|
| Owner includes admin, which includes driver. Clients are separate and inherit nothing | `lib/roleModel.ts`, RLS | `docs/admin-audit/01-architecture.md` |
| Only active accounts have access, and only within their organisation (the owner sees all) | RLS, Edge Functions | same |
| Drivers see only jobs assigned to them, and no prices | RLS | migrations `20261116120000`, `20261121110000` |
| "Collected" and "delivered" emails go only to portal users the office invited, at most once per job. They are **on by default** and switched off per client | Database, `notify-customers` | migration `20261113184311` |
| Aborts and cancellations never email a customer by themselves | Database and app | `docs/abort-workflow.md`, `docs/job-cancellation.md` |

Per-user permission overrides are only partly enforced: see F-04 and R-03 in `docs/admin-audit`.
