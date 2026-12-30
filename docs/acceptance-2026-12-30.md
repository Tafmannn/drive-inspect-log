# Axentra app acceptance review · 30 December 2026

Scope covers the admin evidence and closure queues, client diagnostics and signed-in page loading. Baseline is main at 80c8d7f. No production data changes, subscription changes or deployment.

| Finding | Change | How to verify |
| --- | --- | --- |
| The mobile dashboard reported zero jobs ready to close while POD Review showed one. Three completed jobs with missing inspections incorrectly reduced the active count. | Share the POD Review rules for active jobs, collection and delivery inspections, and the latest active delivery signatures. A failed signature read leaves the count unknown. | Reproduced on staging. After the change the tile and its destination both showed one ready job. The three separate evidence gaps remained visible. |
| The seven-day jobs queue could include archived or failed jobs. Large queries could omit jobs or dismissals after a response limit. | Match completed and pending statuses with the dashboard, use the same seven-day cutoff and read the complete ordered result for the dashboard and acknowledgement list. | Regression tests cover the cutoff, excluded statuses, 202 acknowledgements, mismatched and expired rows, and incomplete reads. The live staging count decreased on dismissal and recovered on undo. No tagged test dismissals remained. |
| The filtered POD page displayed “1 jobs”. | Use the singular for one filtered row. | Check the ready view with one eligible job. |
| Browser layout notices appeared among uncaught application errors. | Record the two exact ResizeObserver notices as informational only when there is no exception. Keep other errors and historical logs intact. | Test both messages with and without a thrown exception. This does not resolve any underlying layout issue. |

## Limits on sign-off

The browser checks use a locally served build against staging. Page visits cover mobile driver, desktop admin and desktop super admin routes. They do not prove every action works. The Jobs list retains its existing 300-row warning. The separate all-time evidence bucket and seven-day queue can differ by design.

Hosted production verification was blocked by the hosting provider's browser check. A release decision still needs checks on the deployed version, including physical iOS and Android offline evidence capture, interruption and recovery, signature persistence after reopening, and a final POD comparison. Use controlled test data and avoid external sends.
