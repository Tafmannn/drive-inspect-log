# Driver Pay 18: deliveries that lost their signatures

Migration: `20261228090000_driver_pay_18_unsigned_deliveries.sql`, straight after batch 17.

**On staging since 28 Dec 2026** (rehearsal run 52274530015, apply run 52275236790, commit `1dcb984`), on top of batch 17.
**Live since 28 Dec 2026** (#272, commit `4607a51d`), database and app. The live pay functions, rights, tables and
triggers match staging, and existing earnings, evidence and inspections did not change.

**Release order:** database first, then the app. The live app keeps working on the updated database.

## The fault

When the connection dropped while signatures were uploading, older versions of the app could send the inspection without
them. The driver had signed, but the job was completed with no signatures, and its pay could never be approved: the
approval needs both delivery signatures and there was no way to add other proof. The settlement for that week was held too.

The app has kept the signatures since 21 Dec 2026 (`5784aad`), and the database has refused an unsigned delivery since
26 Dec (`20261226100000_driver_pay_reconciliation.sql`). Pickups had no such check in the database.

## Now

**It can't happen again.** The database refuses a pickup or a delivery sent without both signatures, whichever version of
the app the phone runs. The inspection stays on the phone with its signatures, under Pending Uploads, with a Retry button.

**A job already caught by it can be cleared.** Under **Finished jobs to check**, the job offers **Confirm the delivery
another way**. An admin chooses the proof (a message from the customer, a signed paper copy, or other) and writes who
confirmed it, when, and where the proof is kept.

- It replaces the signature check only. Photos, times, route, driver and agreement are checked as before.
- It approves nothing. The pay appears on the job, and is still ticked and approved in the usual way.
- The inspection is never changed, and its report still shows no signatures.
- Every step is kept for good, with who did it and when, in `driver_pay.unsigned_deliveries` and the audit trail. The proof
  is also part of the evidence that the approval is tied to.
- It can be undone until the pay is approved. After that, the earning is corrected in the ledger.
- Split jobs are left out: each leg has its own signed documents.

Signed deliveries keep exactly the same evidence and fingerprint, so approved pay is not affected.

## Evidence

`supabase/tests/driver_pay_18_unsigned_deliveries.sql`, in the full regression suite: who may do it, retries, undo, stale
approvals, missing photos, one missing signature, settlement totals, refused pickups and deliveries, and a rollback that
restores every function. Screens: `src/features/driver-pay/PaidOutside.test.tsx`.

## Going back

`supabase/rollback/20261228090000_driver_pay_18_unsigned_deliveries.down.sql`, before batch 17's. It refuses to run once a
delivery has been confirmed, because pay approved on that proof would then be held.
