# Cancelling a booking

Use **Cancel Job** when Axentra or the client withdraws a booking before collection. Select the party, add an optional explanation, then confirm **£0**. If the driver attended the collection address and could not obtain the vehicle, use **Abort Job**. A confirmed abort has its own fee review.

On desktop, open the job, choose **More**, then **Change status, cancel, abort or delete**. On a phone, open the job actions and choose **Cancel Job**. A collected vehicle needs an operational decision. Only use the existing Super Admin correction process for an incorrect recorded status. Its separate reason and audit trail still apply.

## Behaviour and audit scope

| Area | Expected result |
| --- | --- |
| Booking and dispatch | Cancelled stays searchable as a separate outcome. Active work, unassigned work, run order, POD queues and delivered totals exclude it. Active, completed and cancelled filters retain their existing distinct definitions. |
| Activity and recovery | The current cancellation reason and the history entry are written in one transaction. A changed booking revision stops a stale confirmation. Pending abort requests are superseded and open QR codes expire. Reopening uses the existing new-run procedure. The old reason stays in history. |
| Evidence and offline work | Existing records stay on file. The job no longer requests evidence, inspection, damage or proof of delivery. Captured local data is not purged by cancellation. A stale submission must not reactivate the cancelled job. |
| Client contact | Portal and automatic status email rules already distinguish the outcomes. The manual report endpoint also refuses both collection and delivery reports. Cancellation sends no new email. |
| Money | Stored quotes stay intact. Job records and job CSV show a £0 charge. An aborted job shows its approved Abort fee there, or no price until a fee is approved. No invoice or expense recharge can be linked to the cancelled job. A live invoice blocks cancellation until resolved through the existing finance workflow. Cancelling an invoice by itself does not cancel its jobs. |
| Driver performance | Office and client cancellations are separate from failed jobs. They do not reduce completion or evidence scores. Failures still count in the denominator. |
| Driver pay, accounts and profitability | Existing earnings eligibility excludes cancellations. No new abort fee, automatic settlement reversal, expense deletion or accounting adjustment is created. The existing completed-job margin report still covers completed jobs only. |

## Release checks

1. Check for existing cancelled jobs with live invoice lines, legacy invoices, recharged expenses or pending abort requests. Review any conflicts individually. The migration does not rewrite financial history.
2. Run the migration and the rollback-only scenario in `supabase/tests/job_cancellation.sql` on a disposable database or staging. The scenario requires the existing abort workflow, MOT and invoice migrations.
3. Deploy the database guards before the matching application and update `send-pod-email` in the same release. An older client that submits a cancellation without its source may receive a refusal. Refresh affected clients.
4. Check a client cancellation and an Axentra cancellation on both layouts. Verify the driver loses access, the original quote returns on reopening, and an abort still follows the fee process. Check a second session with an invoice draft left open during cancellation.
5. For rollback, retain the no-charge database protections until all clients are compatible. Do not repair a disputed financial record automatically.
