# Architecture map

Roles and access in depth: `docs/admin-audit/01-architecture.md`.

```
Phone / desktop (React app + service worker)
   │  sign-in, reads and writes          │ photos, email, lookups, admin actions
   ▼                                     ▼
Supabase Auth + Postgres (RLS, RPCs)   Edge Functions ──► Google Cloud Storage, Resend, DVLA, DVSA, Google
```

## Boundaries

- **The database decides.** Row-level security and `SECURITY DEFINER` functions hold the rules. State changes with
  consequences go through RPCs: `submit_inspection`, `complete_job`, `confirm_job_abort`, `reopen_job`, `driver_pay_*`.
- **Edge Functions check the caller themselves.** `verify_jwt` is off for all of them; `functions/_shared/auth.ts`
  verifies the token, then reads role and organisation from `user_profiles`.
- **The browser never holds a secret key.** `src/lib/supabaseTarget.ts` stops a build or dev server aimed at the wrong project.

## Where to look (`src/`)

| Topic | Start at |
|---|---|
| Routes and guards | `App.tsx`; phone and desktop versions are paired with `BySize` |
| Sign-in and roles | `context/AuthContext.tsx`, `lib/roleModel.ts` |
| Controller desktop | `features/control/desktop`, `features/control/pages`, `features/control/config/navigation.ts` |
| Driver inspection | `pages/InspectionFlow.tsx`, then `lib/submitQueue.ts` (the submission) and `lib/pendingUploads.ts` (its photos) |
| Damage diagrams | `features/damage` |
| Reports | `lib/podReportModel.ts` (content), `lib/podPdf.ts` (layout) |
| Invoices | `features/invoicing`, `lib/invoicePdf.ts`, `lib/invoiceReadiness.ts` |
| Accountant pack, VAT periods, Xero | `features/accounts` |
| Driver pay | `features/driver-pay`; calculation is in the `driver_pay` database schema |
| Pricing and offers | `lib/pricingBrain.ts`, `lib/offerEvaluator.ts` |
| Alerts | `features/attention/engine/exceptionEngine.ts` (pure) |
| Feature switches | `lib/featureFlags.ts` |
| Generated database types | `integrations/supabase/types.ts` (about 4,000 lines: search it, don't read it) |

## How an inspection reaches the office

1. Photos, signatures and answers are saved on the phone first (IndexedDB).
2. Submit calls `submit_inspection`, which is safe to repeat for the same submission. Offline, the whole submission waits.
3. Photos become uploadable only once the submission is accepted, then upload in the background with retries.
4. A photo is never thrown away silently. If the job was reassigned, it stays on the phone, marked as blocked.

## Backend (`supabase/`)

| Folder | Holds |
|---|---|
| `migrations` | Schema history. It can't be replayed from empty; see `docs/deployment-control.md` |
| `bootstrap` | Approved schema-only copy of production that tests start from |
| `rollback` | A `.down.sql` for release-set migrations |
| `tests` | SQL scenarios, run on throwaway databases only |
| `functions/_shared` | Shared rules for the Edge Functions: access, email, PDFs, MOT decisions |
