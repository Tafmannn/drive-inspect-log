# Driver Pay 19: overrides that carry through, and Back that goes one step

Migration: `20261228230000_driver_pay_19_overrides_carry_through.sql`, after batch 18.
**Release order:** database first, then the app. The live app keeps working on the updated database.

## The faults (job AX0105)

1. A super admin put a delivered job back to "delivery in progress" to add its missing signatures. The app and
   `submit_inspection` both still refused the second delivery, so the signatures were dropped and the status stayed put.
2. Any status override held the job's pay for good, with no way to clear it. That error also came before the
   missing-signature one, so "Confirm the delivery another way" was never offered.
3. Closing a job with acknowledged gaps was never passed on to Driver Pay.
4. Changing or closing a job didn't refresh open Driver Pay screens.

## Now

- A reopened delivery can be sent again. It keeps its original delivery date, so its pay day doesn't move. If the
  app has to undo that submission, the earlier inspection and its damage come back instead of being archived.
- An override holds pay only until the job is closed. Only an admin can close a job.
- Closing with missing evidence on the POD page asks for a reason (`complete_job_with_override`). If the delivery
  signatures are missing, the reason is saved as the "other proof" of batch 18. A super admin's override straight to
  Completed does the same. Split jobs, and admins without pay approval rights, still confirm on the pay page.
- The inspection is never altered, its report still shows no signatures, and a person still approves the pay.
- Back goes POD, job, then the same Driver Pay section with its organisation, dates, filters, ticks and scroll position.
  Moving between sections is a step Back undoes.

## Evidence

`supabase/tests/driver_pay_19_overrides.sql` in the earnings suite, `src/test/driver-pay-back-navigation.test.tsx`,
`src/test/complete-job-override.test.ts`.

## Going back

`supabase/rollback/20261228230000_driver_pay_19_overrides_carry_through.down.sql`, before batch 18's. Roll the app back first.
