# Status colour map

Source of truth in code: `src/lib/statusTones.ts` (tested by `src/test/status-tones.test.ts`). Colours are
display-only: no status value, transition, eligibility or compliance rule changed.

| Tone | Meaning | Look |
| --- | --- | --- |
| success | positive, done, valid | green |
| warning | genuinely needs attention soon | champagne amber |
| danger | failed, expired, overdue, blocked | crimson |
| info | an active process | cobalt blue |
| neutral | routine, waiting, inactive, closed without fault | slate |

**"Pending" is not automatically a warning.** Routine waiting states are neutral.

## Jobs (`jobStatusTone`)

| Status | Tone |
| --- | --- |
| draft, pending, incomplete | neutral |
| new / ready_for_pickup (unassigned) | neutral |
| assigned, pickup in progress/complete, in transit, delivery in progress | info |
| delivery_complete, pod_ready, completed | success |
| archived, aborted | neutral |
| cancelled, failed | danger |

## Abort workflow (`abortTone`)

requested / pending / pending_review → warning; every decided state → neutral.

## MOT and vehicle compliance (`motTone`)

valid, exempt → success · expiring → warning · unverified → warning · expired → danger · unknown → neutral.
The MOT rules themselves are unchanged.

## Uploads and evidence (`uploadTone`)

queued, pending, uploading, submitting → info · retrying / failed-will-retry → warning ·
needs attention → danger · synced, done → success.

## Expenses (`expenseTone`)

approved, reimbursed, paid → success · rejected → danger · submitted / pending review → neutral.
A missing receipt is shown as a warning (a real gap), not as an expense status.

## Invoices (`invoiceTone`)

paid → success · overdue → danger · due today → warning · sent → info · draft, issued, due, cancelled,
credit note → neutral.

## Driver pay and settlements (`settlementTone`)

payable, approved, paid, fully_paid, settled, locked, verified → success · held*, overdue, failed, rejected,
superseded, not_reimbursable → danger · draft, recorded, partially_paid and other routine states → neutral.

## Command Center KPIs

| KPI | Tone |
| --- | --- |
| Unassigned | neutral |
| Stale (>24h), when non-zero | warning |
| Evidence gaps, when non-zero | danger |
| POD review | info |
| Active / In transit / Ready to dispatch | info |
| Completed today | success |
| Exceptions (high severity), when non-zero | danger |
| Receipt compliance below 80% / no receipt | warning |

## Attention Center severity

critical, high → destructive · medium → grey secondary chip · low → outline chip.
