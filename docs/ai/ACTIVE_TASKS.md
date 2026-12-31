# Active tasks

Check this **and** the open pull requests before starting: GitHub is the live list, this file records what GitHub can't
show. Add your row when you start and remove it when the work is merged or dropped. One branch per task, one assistant
per working tree.

Last compared with GitHub: 31 December 2026. All pull requests target `main` unless marked.

| Work | Branch | PR | State | Watch out for |
|---|---|---|---|---|
| Development environment and shared knowledge | `claude/inspiring-shannon-nseewj` | none | TESTED, awaiting the owner's review | Changes `AGENTS.md`, `CLAUDE.md`, `docs/ai`, `scripts/dev` |
| Movex import | `claude/movex-intake` | none | IN DEVELOPMENT; its migration is already on staging | Touches navigation, finance and invoicing screens |
| Free secret and migration checks on PRs | `claude/free-pr-checks` | 289 | Ready for review | |
| Closure and missing-evidence counts | `fix/acceptance-queue-integrity` | 288 | Draft, checks green | |
| Release checks: partial results | `fix/release-partial-results-20261230` | 286 | Draft | May be partly covered by merged PR 287 (UNVERIFIED) |
| Invoice queue: 400 for bad requests | `fix/invoice-queue-invalid-request-20261230` | 285 | Draft | Same |
| Corrected inspections keep damage and photos | `fix/operational-review` | 280, on top of 279 | Draft | Migration dates, see below |
| Axentra job numbers everywhere | `fix/finance-inbox-job-number` | 279 | Draft | Migration dates, see below |
| Driver-week simulations (tests only) | `chatgpt/operational-week-ci`, `chatgpt/driver-week-ci`, `chatgpt/driver-journey-load`, `chatgpt/pay-200-simulation` | 281, 274, 267, 264 | Draft | Not for release |
| Driver pay refresh after plan saves | `chatgpt/scoped-pay-refresh` | 268 | Draft | |
| V3.2 colours, notes and receipts | `chatgpt/axentra-v32-feedback` | 238 | Draft, oldest | Likely conflicts |

**Migration dates.** PRs 279 and 280 add migrations dated 29 December, 11:00 to 12:40. Production's latest is
`20261229230000`, so they would arrive out of order. Rename them to a later date before merging.
