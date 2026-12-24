# Visual audit register

Every colour indicator finding from visual refinement v1, with its outcome. The day-to-day batch log is in
[EXECUTION_REGISTER](EXECUTION_REGISTER.md).

## Audit counts

Measured with a one-off scanner using the same regexes as `src/test/colour-governance.test.ts`, over every
non-test `.ts`/`.tsx` file in `src/`. Baseline = `main` at `46bdc859`; final = this branch.

| Measure | Baseline | Final | Change |
| --- | --- | --- | --- |
| Source files scanned | 528 | 532 | +4 new helpers (statusTones, userFacingError, InlineError, DriverNote) |
| Raw palette colour classes (red, orange, amber, yellow, green, emerald, lime, rose, teal, blue, sky, violet, purple, indigo, pink, fuchsia, cyan) | 222 in 29 files | 80 in 8 files | −64% |
| Arbitrary hex classes (`text-[#…]`) | 95 in 10 files | 72 in 7 files | −24% |
| Inline colour literals (`color: "#…"`) | 18 | 14 | −4 |
| `style={{ backgroundColor/color }}` on badges | 21 | 6 | −15 |
| 6-digit hex literals (all uses, incl. SVG, PDF, charts) | 203 | 176 | −27 |
| Toast calls / destructive | 265 / 154 | 265 / 154 | unchanged (no messages removed) |
| `variant: "success"` / `"info"` literals | 5 / 7 | 21 / 13 | confirmed successes now say so |

The B00 register counted 177 raw classes using a narrower family list (status hues only). The table above
uses the broader list enforced by the governance test, for both columns.

Everything left is a justified exception, each capped in `colour-governance.test.ts`: fixed navy auth screens,
the portal hero, the Digital ID card, the brand header, `StatusPill`/`InlineError` dark-surface variants, the
vehicle damage diagram and `TONE_HEX` (print source).

## Findings and outcomes

| # | Finding (before) | Where | Outcome |
| --- | --- | --- | --- |
| 1 | Warnings rendered rust-orange (`#AE5109` family) | MOT card, banners, KPIs | Warning retuned to muted champagne amber (#825B0D on #FBF5E5) |
| 2 | IN PROGRESS orange-brown, COMPLETED purple, ABORTED orange-brown, READY green | job badges (15 sites) | `jobStatusTone`: in progress blue, completed green, aborted and ready neutral |
| 3 | Status badges used inline hex, ignored dark mode | 15 badge sites | `data-status-tone`, theme-aware |
| 4 | Destructive toast was a solid red slab; close button invisible on touch | toast | Card with crimson border and icon chip; close always visible |
| 5 | Toast at `top-0` with no safe-area inset on phones | toast viewport | Safe-area aware top placement, max 3, dedupe |
| 6 | Raw database/network text could reach users in error toasts | 154 destructive toasts | `sanitizeErrorText` replaces technical clauses, keeps guidance |
| 7 | DVLA failure was bare red text without an icon | job form | `InlineError` |
| 8 | Error presentation differed screen to screen | ~30 places | `InlineError` banner/field/dark |
| 9 | Optional driver notes looked like a disabled footnote | inspection flow | Own card, label, Optional chip, helper text, 112px field |
| 10 | Upload states in raw blue/indigo; retrying and failed looked the same | uploads | `uploadTone`: retry amber, needs attention crimson |
| 11 | Unassigned KPI crimson; POD review and In transit amber | Command Center | neutral / info / info |
| 12 | Portal used 21 hard-coded `#1E4FA8` classes | customer portal | `primary` / `primary-soft` tokens |
| 13 | Role badges in raw violet/blue | user lists | accent / primary tokens (identity, not status) |
| 14 | Digital ID grace/revoked notes in raw amber/red | Digital ID | warning / danger tokens |
| 15 | Success colour #087F5B (plan) fails 4.5:1 on its tint | tokens | Minimal AA adjustment to #066F50; warning #825B0D |
| 16 | Sonner mounted with no callers, styled differently | App | Restyled to the same standard; left mounted (removing it is out of scope) |
| 17 | Auth pages used yellow for notices on navy | Welcome, Reset password | dark-surface amber |

## Out of scope (recorded, not changed)

- Finance chart palettes (Recharts series colours) are data colours, not status; they were left alone.
- PDF/print layouts keep literal hex because they cannot read CSS variables; they read `TONE_HEX`.
- No change to any status value, money calculation, MOT rule, permission or RLS policy.
