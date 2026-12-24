# Batch 08: subcontractor terms

Adds four optional rules to a driver agreement. An agreement without them calculates, reimburses and fingerprints exactly as before.

| Rule | Stored as | Effect |
|---|---|---|
| Share of an expense repaid | `expense_policy.repaid_percent` `{"Train":"50"}` | The approved reimbursement is that share of the claim, rounded half up to the penny. Categories not listed are repaid in full. |
| Agree first | `expense_policy.prior_approval` `["Tolls"]` | Approval needs a note of who agreed it and when (`expense_approvals.prior_approval`). |
| Unpaid waiting | `waiting.free_minutes` `"30"` | Staff record the full wait; the engine takes the minutes off each job. |
| Abort fee at collection only | `abort.stage` `"collection"` | Staff must record whether the driver reached collection (`abort_at_collection`). Yes pays the fee, no pays nothing, unanswered is refused. |

A category that is not ticked is not repaid, so there is no 0% setting. The abort question is never answered from the job status: a driver can be on site without having started collection in the app. The status is shown as a hint. A fixed abort fee does not include waiting time or overnight pay, as before.

## Expense categories

Train, Coach, Bus / Underground and Taxi are new. "Public Transport" stays valid for existing claims and is only offered where it is already used. In Xero exports they use the same default account as Public Transport.

## Agreed default terms

Flat fee £25 covering 50 miles, then £0.30 a mile. Waiting £10 an hour after 30 minutes. Overnight £20. Abort at collection £25. Train and Coach 50%. Bus / Underground not ticked. Tolls and Taxi ticked with Agree first. Weekly settlement. These are entered per driver; nothing is preset.

## Database

`20261224090000_driver_pay_08_subcontractor_terms.sql` replaces the Batch 01 definitions of the validator, calculator, work facts, evidence review, expense candidate and expense approval. Apply it before the screens. The live app keeps working with it because the new approval argument is optional. **Merging to `main` applies it to production.**

The rollback is refused while any agreement or approval uses these rules, because the earlier functions would ignore them and overpay.

## Known limits

Company profit figures outside Driver Pay (accounts, profitability) still count the full receipt, not the repaid share.

Tests: `supabase/tests/driver_pay_08_subcontractor_terms.sql`, the shared calculation vectors, and `subcontractorTerms.test.tsx`.
