# Movex import

Brings accepted Movex jobs and paid invoices into Axentra from the owner's Gmail. Uses only free tools: Google Apps Script, `unpdf` (MIT) and Tesseract (Apache 2.0).

## How it works

1. **Gmail script** (`src/features/movex/lib/intakeScript.ts`), created on the Movex page and pasted into Google Apps Script. Every 10 minutes it posts new Movex emails to the `movex-intake` function. It has read-only Gmail access.
2. **`movex-intake`** finds the organisation by the SHA-256 of the script's key, refuses mail Gmail could not verify, and reads the email or PDF with `_shared/movexParse.ts`. Emails it can't use are listed on the Movex page (`movex_problems`).
3. **Accepted job** → `movex_import_accepted`. Links a job that is already in Axentra (same client, same route, within three days, or its notes name the Movex job ID); otherwise makes a priced draft.
4. **Screenshots** → `/control/movex/:id`. Read in the browser and not uploaded. A person checks the details, then the draft goes live. A red R marks a return car, which becomes a second job on the reversed route.
5. **Paid invoice** → `movex_import_invoice`. Recorded as paid when the job is finished, the registrations match and the amount is the agreed price. Otherwise it waits under "Invoices to check".

## Money rules

- Job price = agreed price − fee − VAT on the fee. The percentages are set on the Movex page. Prices already set are never overwritten by an import.
- One price covers both cars. It sits on the outbound job; the return job is £0 with `job_pricing.pricing_metadata.included_with_job_id`. Profitability shows the two as one row.
- The invoice is recorded at the full amount and the fee appears in the accounts pack as a "Platform fees" expense.

## Release order

1. Apply `20261230230000_movex_intake.sql` to staging, then production. Rollback: `supabase/rollback/20261230230000_movex_intake.down.sql`.
2. Deploy the `movex-intake` function. It needs no new secrets.
3. Release the app.
4. On the Movex page: save the fee, create the script, and follow the steps shown. The first run covers the last five weeks.

## If Movex changes something

- Email or PDF layout: imports stop and the emails are listed on the Movex page. Fix `movexParse.ts` and its tests.
- App layout: details are left blank rather than guessed. Fix `movexScreens.ts`.
