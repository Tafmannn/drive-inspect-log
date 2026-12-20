# Axentra visual refinement v1 — final report

Date: 20 December 2026 · Branch `feat/axentra-visual-refinement-v1` · PR #237 (open, not merged)

## 1. Executive summary

Axentra now has one status colour system, aligned to navy and cobalt. Warnings are a muted champagne amber
instead of rust-orange; errors are a refined crimson; success is deep green; active work is blue; routine
waiting is neutral slate. Error and notification design is consistent across the app: notifications appear at
the top, under the notch, with an icon, a visible close button and plain-English text. Optional driver notes
have their own clear card. A new test stops raw colours from coming back.

The change is **visual only**. No status value, money rule, MOT rule, permission, RLS policy, schema or
feature flag was changed, and no toast message was removed.

**Verdict: ready for owner review and staging sign-off; not yet production-ready.** Before merging, a person
should check it on a real iPhone (PWA) and on Android. All CI checks pass on the PR.

## 2. Repository

| Item | Value |
| --- | --- |
| Base | `main` `46bdc859`, then merged `f46e9327` (#234, #236) |
| Commits | `2741209c` first pass · `eda23e6c` B00 · `49197edb` B01 · `363fbd2f` B02 · `194ab4f7` B03 · `7ce625fa` B04 · `bb2a4ade` B05 · `e9a3ef23` merge · `45ef40d4` CI fix |
| Scope | ~95 files; all source changes are presentation, tests, docs and capture scripts |
| Preview branch | `deploy-preview/axentra-visual-refinement` (staging) |

## 3. Audit counts

| Measure | Before | After |
| --- | --- | --- |
| Raw palette colour classes | 222 in 29 files | 80 in 8 files (all justified) |
| Arbitrary hex classes | 95 in 10 files | 72 in 7 files |
| Inline badge colour styles | 21 | 6 |
| Status pills below 4.5:1 (rendered) | not measured | 0 of 760 |

Details: `VISUAL_AUDIT_REGISTER.md` (17 findings with outcomes).

## 4. Design changes

- Semantic families success, warning, danger, info and the new neutral, each with base, foreground, soft,
  border and strong, in light and dark. The approved palette was used except success and warning text, which
  were darkened just enough to pass WCAG AA (#066F50, #825B0D).
- `statusTones.ts` maps jobs, MOT, uploads, expenses, invoices, aborts and settlements to tones; 15 badge sites,
  KPIs, the portal, role badges and the Digital ID now use it or the tokens.
- Reference: `DESIGN_SYSTEM.md`, `STATUS_COLOUR_MAP.md`.

## 5. Notifications and errors

Top placement with safe-area inset; card style with semantic border and icon chip; close always visible;
timing by severity (4–8s, persistent for progress, offline and critical); at most 3 visible; duplicates
suppressed; technical error text replaced with plain English while keeping recovery advice. `InlineError` for
errors on the screen. Reference: `NOTIFICATION_STANDARD.md`.

## 6. Driver notes

Pickup and delivery: own card, visible "Driver notes" label (also the accessible name), "Optional" chip,
helper text saying the note appears on the report, 112px resizable field. Draft restore and autosave are
covered by tests. Notes that are filled in display through `DriverNote` on job detail and review.

## 7. Visual evidence

Fixture data only (fake Supabase host; no customer data). 31 screens × 320/390/768/1024/1440 × light/dark:
310/310 captures, 0 page errors, 0 horizontal overflow. Before/after comparison sheets were reviewed for job
detail, driver home, uploads, Digital ID, Command Center and portal. Captures are local artefacts and are not
committed.

## 8. Tests

291 files / 2955 tests pass; typecheck passes; no new lint problems. New suites: semantic-tokens-contrast (20),
status-tones (29), notification-standard (21), colour-governance (4), driver notes (+3). Mutation checks: the
contrast test fails when the success token is set to the unadjusted value, and the governance test fails when a
raw class is added. Both changes were reverted.

## 9. Performance

Bundle: CSS −1.2 KB; JS +2.3 KB gzip. Lab runtime (production build, `/login`, 4× CPU, 15 interleaved runs):
no measurable change. A pre-existing 0.094 layout shift on `/login` shows up in both builds. 120Hz cannot be
forced or measured here; motion uses only transform and opacity and respects reduced motion
(`MOTION_STANDARD.md`).

## 10. Deployment

Staging preview READY, and the built client was verified to target the staging Supabase project. Browser
smoke test on the preview (`/login`, `/forgot-password`, 404; 390px and 1440px): all render, 0 page errors,
0 horizontal overflow, and the only Supabase host contacted was staging (`mfedxybzajdgavzmajkl`). Branch-scoped
preview variables were copied from `deploy-preview/staging`. Production was not touched: nothing was merged
to `main`, and no Vercel CLI or redeploy hook was used.

CI on PR #237 (`cdf0b530`): validate, SonarCloud, SonarQube, Retina brand QA and conditions all pass. Retina
brand QA first failed on a pre-existing race in its capture script; that is fixed in `45ef40d4` with the
assertions unchanged.

## 11. Limitations

- No real iPhone, installed PWA, Android, 120Hz hardware or screen reader here. `VISUAL_QA_CHECKLIST.md` lists
  these manual checks.
- Authenticated staging flows need a staging test account.
- Pre-existing issues recorded, not fixed: the `/login` layout shift and the lint debt in touched files.

## 12. Rollback

Revert the PR merge commit (or the branch commits, newest first). There are no migrations, data or environment
changes for production. To retire staging, delete `deploy-preview/axentra-visual-refinement` and its four
branch-scoped preview variables.
