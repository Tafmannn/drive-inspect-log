# Driver Pay Batch 04 — reviewed advance reversals and accounting transfer packages

## Boundaries (18 December 2026)

Batch 03 remote head `d8e4c2e16d737836a717368f2214a4a8c52ab1ef` passed all five GitHub workflows. Owner instructed continuation on isolated branch `chatgpt/driver-pay-batch-01`, draft PR #224 for CI only. No main merge, hosted database changes, deployment, external financial/accounting connection, bank transaction, email, pilot activation or go-live. Synthetic database fixtures only.

## 017 — Reviewed consumed-advance reversal

- The existing straightforward bank reversal remains available for an unconsumed advance or an ordinary uncorrected transfer. It refuses previously consumed credit.
- Staff can now preview the **exact** direct cash allocations and consumed advance allocations affected by a real externally verified full bank reversal. The preview separately identifies unused credit cancelled, each settlement's previous and resulting due balances, currency, and blocking exceptions.
- The approval locks the driver ledger and bank reference, checks the exact current fingerprint, unique reference, idempotency key, date, actor permission and organisation; verifies reconciled balances immediately after posting. Original transfer, credit, allocation and statement rows are immutable. The reversal record excludes reversed cash and payment-origin credit allocations from effective balances, reopening obligations instead of manipulating history.
- An affected settlement with a correction, source hold, inconsistent scope, or an allocation dated after the proposed reversal, or an unreconciled ledger remains blocked. A simple or reviewed reversal never initiates or reverses a real bank transfer. If bank cash was only partly returned, there is no partial-cash reversal yet: use a separately reviewed future workflow, never misrepresent the actual bank movement.
- Closed-month exports preserve their approved snapshots; a subsequent verified bank reversal appears on its actual cash reversal date in the open accounting period. A new statement snapshot reflects reopened balances; prior issued PDFs/JSON remain unchanged.

## 018 — Accountant-verified mapping and closed-month accounting packages

- Super admin explicitly verifies four logical account codes with an accountant (remuneration, reimbursements, opening balances, external transfers). Destination is Xero, QuickBooks, Sage or Other. Revisions immutable, no default codes or credentials, codes validated as text so leading zeros are preserved. An updated mapping cannot silently alter issued history.
- Admin/super admin reviews closed-month totals against the original closed snapshot and current historical totals. Missing mapping, holds, stale review, reconciliation drift and duplicate package are blocked. Exactly one immutable package per closed month, independent of destination. Payload includes dates, mapping revision, destination, exact minor-unit amounts, basis, currency/exponent, account codes and a review fingerprint. No driver identifier, name, bank reference, receipt, mileage, or underlying evidence in the package.
- Staff may download the original mapped CSV again; import account codes as text. This is a **neutral aggregate accountant-review CSV**, not a balanced journal, tax return, VAT claim or direct Xero import/API integration. Approval-date accrual totals are kept distinct from cash-date movements to prevent conflating obligations and transfers. No external account codes have been assigned for Axentra.
- Separate, explicit confirmation that the actual handoff outside the app was independently verified. Unique reference, one confirmation per package, exact retry, immutable audit history; no implied provider delivery, accounting software receipt or successful import. The app cannot detect an externally duplicated import, so staff must verify it. The existing approved-account totals report remains a review-only CSV for dates that are not closed.
- Closed-month issuance is a conservative design choice: avoids overlapping export ranges and repeated dispatch. Review this choice and the accounting treatment with the owner/accountant before live use.

## Verification

Clean local PostgreSQL 17 replay applied 148/148 migration versions. All driver-pay SQL scenarios, RLS and security scenarios, down/up rehearsal, populated re-application and legacy/digital ID regressions passed. The new advance scenario covers a real direct cash allocation, a consumed credit allocation, unused advance, a later cash movement invalidating an earlier reviewed fingerprint, reopened balances, original statement preservation, permission denials and refusal to reverse a corrected affected lock. Accounting scenario includes nonzero historical GBP rows, missing/invalid map, privacy, stale revision, leading zero codes, exact retry, duplicate issue/handoff, immutable history and private table access. Real loopback GoTrue/PostgREST: 200 checks, including exact retry/concurrent issue and reversal, cross-organisation denial, mapping permission/leading zero codes, package lifecycle and exact reconciliation. 41 focused workspace/PDF tests pass. Full Vitest coverage regression: 265 files / 2,709 tests; TypeScript, Vite production build and targeted ESLint pass. Static migration inventory/reapply/rollback, security and secret scans pass. The Supabase CLI and hosted advisors were not available locally; migrations use the repository format and a disposable PostgreSQL/GoTrue/PostgREST rehearsal instead. Local shims and synthetic work do not constitute hosted validation or actual independent accountant verification.

## Remaining constraints / next stage

- Full partial/replacement source adjustment based on corrected evidence and complex reversals involving downstream corrections or partial bank returns remain held. Later currency opening policy is still to be designed; no automatic FX, wage deduction or account journal posting.
- Direct Xero OAuth/API connection, tax-code and balanced-journal mapping, provider-side idempotency/reconciliation and independent accountant mapping require separate design, credentials and approval. Use the mapped CSV only as a review artefact until then.
- Split handover actual route/leg evidence capture, genuine push/email alerts, unusual finance activity alerts, and safe statement retry after confirmed non-delivery are outstanding.
- Existing dependency audit reports 3 critical and 1 high locked dependency advisory; no dependency packages changed. Repository-wide lint backlog remains; targeted touched driver-pay lint passes. Resolve release blockers in their own tested change set. Hosted Storage/Vault/Edge, actual provider email, visual/browser QA, staging backup and performance/permission testing are outstanding.
- Owner/accountant must confirm allocation policies, accountant mapping, pilot cutoff and opening balances. Use synthetic and controlled staging cases, training and super-admin go-live signoff before genuine payments.

## Rollback

Reverse 018, then 017, then prior migrations. Both down files refuse to destroy populated financial history; if genuine package or reviewed reversal exists, use audited forward fixes and freeze affected actions instead. No data deletion or historical rewrite.
