# Batch 07: pay statement redesign

Owner approved layout option A and its content on 23 Dec 2026.

- **Renderer:** `supabase/functions/_shared/driverStatementPdf.ts`, shared by the
  in-app download and the archived/emailed copy (`driver-statement`). It follows
  the invoice's look (`src/lib/invoicePdf.ts`); change the two together.
- **Display details:** `issued_statements.presentation`, frozen at issue by
  `driver_pay.statement_presentation()`. It holds the job number, registration,
  collection/delivery towns, leg number, expense category and business/contact details.
  It is separate from `payload` on purpose: `payload` decides whether a statement
  is current and whether a send is a duplicate, and display edits must not affect that.
- **Still never shown to drivers:** mileage, variance, rates, job/customer revenue,
  customer names, street addresses, evidence paths, internal reasons, audit.
- **Relay legs:** a town is shown only where the leg starts or ends the job. The
  handover point is omitted, not guessed.
- **Branding:** Axentra organisations get the logo. Any other organisation gets its
  own name in text; per-organisation logos are not implemented.

## Release order

1. Migration `20261224010000_driver_pay_07_statement_presentation.sql`.
2. Edge Function `driver-statement`.
3. Front end.

Each step works with the previous version of the others: a statement without display
details falls back to its stored wording. An archived PDF is never re-rendered.
Driver Pay has been on in production since 19 Dec 2026 (`app_settings.DRIVER_PAY_ENABLED`).

Tests: `src/features/driver-pay/statementPdf.test.ts` and
`supabase/tests/driver_pay_07_statement_presentation.sql` (run from
`driver_pay_01_earnings.sql`).
