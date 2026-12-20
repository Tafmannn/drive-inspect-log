# Axentra visual refinement v1 — execution register

Persistent log for the visual refinement programme. **Resume from this file**: it records what is
done, what is outstanding and the exact commands/results. Update after every batch.

## Identity and baseline

| Item | Value |
| --- | --- |
| Repository | `Tafmannn/drive-inspect-log` |
| Implementation branch | `feat/axentra-visual-refinement-v1` (created 2026-12-19; did not previously exist) |
| Baseline (`origin/main`) | `46bdc859` — MOT Compliance V2 (shadow mode) (#235) |
| Prior exploratory commit carried in | `2741209c` (from `claude/vibrant-ramanujan-mwao0x`): first status-colour / InlineError / DriverNote pass |
| Production deploy branch | `main` (auto-deploys to production — **never push/merge without owner approval**) |
| Preview/staging deploy branches | `deploy-preview/<slug>` only (see `docs/deployment-control.md`); every other branch never deploys |
| Production DB / migrations | Out of scope. No migrations, RLS, permission, flag or business-logic changes in this programme |

### Concurrent work touching the same areas (checked 2026-12-19)

| PR | Branch | Overlap / handling |
| --- | --- | --- |
| #227 | `fix/receipt-viewer-form-submission` | Expenses receipt viewer. Do not restyle the receipt viewer internals; coordinate at merge |
| #234 | `feat/client-log-build-version` | Logging only; no overlap expected |
| #228 | `chatgpt/driver-pay-batch-06` (draft, do not merge) | Driver Pay components — keep Driver Pay edits to colour classes only |
| #215 / #216 | staging auth / storage fixes | Infrastructure only |

## Repository findings (Batch 00)

- Stack confirmed: React 18 + TS + Vite 6 + Tailwind 3 + shadcn/Radix, Supabase, Vercel, PWA (custom `service-worker.ts`).
- Toasts: **Radix toast** (`src/components/ui/toast.tsx`, `use-toast`) is the only system in use (~265 call sites,
  154 `variant: "destructive"`). **Sonner** is mounted in `App.tsx` but has **no callers**.
- Central job status display map: `src/lib/statusConfig.ts` (`getStatusStyle`, hex pairs used inline by ~18 consumers,
  including the printed POD). Contract test: `src/test/ui-phase-1a-visual-contract.test.tsx` (hex + ≥4.5:1).
- Semantic tokens: `src/index.css` (`--success/--warning/--destructive/--info` + `*-soft`), mapped in `tailwind.config.ts`.
- Fixture-only browser harness exists: `scripts/mobile-viewport/mock.cjs` (fake Supabase host, no credentials).
- Routes: 70 `path=` entries in `src/App.tsx` (driver, admin, `/control/*`, `/super-admin/*`, portal, auth, dev).
- Non-test `.tsx` files: 283.

### Audit counts (measured with grep, non-test source)

| Measure | Baseline `main` | After prior pass | Final |
| --- | --- | --- | --- |
| Raw semantic Tailwind colour classes (`red/orange/amber/yellow/green/emerald/lime/rose/teal-NNN`) | 177 | 60 | see note |
| 6-digit hex literals in `.ts/.tsx` | 203 | 203 | 176 |
| Inline `style={{ color/background }}` | 22 | 22 | 6 (scanner count; baseline 21 on the same regex) |
| Radix toast calls / destructive | 265 / 154 | same | 265 / 154 |

Final raw-class count with the broader family list enforced by `colour-governance.test.ts`: **222 in 29 files →
80 in 8 files**, all justified exceptions. Full table: `VISUAL_AUDIT_REGISTER.md`.

Hex literals are mostly legitimate (vehicle diagram SVG, PDF layout, brand header, finance chart palette,
status map); each is reviewed in Batch 04/05 and either migrated or listed as an exception.

### Baseline observations (screenshots `shots-before`)

- MOT "Review required" card uses the rust-orange warning tone (`#AE5109` family).
- Job status badges: ASSIGNED/READY green, IN PROGRESS orange-brown (`#7A4A00` on `#FFF1D1`), COMPLETED purple,
  ABORTED orange-brown — conflicts with the approved status map.
- DVLA lookup failure renders as a bare red text line with no icon.
- Command Center KPI icon chips use orange/amber tints for routine counts.
- Destructive toast: solid red slab, close button hidden until hover (invisible on touch), mobile placement at
  `top-0` with no safe-area inset.

## Visual evidence

Script: `scripts/mobile-viewport/visual-refinement-shots.cjs` (31 screens × 390/1440 × light/dark = 124 captures,
fixture backend, reduced motion). Before = baseline worktree of `46bdc859`; after = branch head.
Screenshots are local artefacts (not committed); see "Visual regression findings" for review notes.

| Run | Result |
| --- | --- |
| Before (`46bdc859`) | 124/124 captured, 0 page errors, 0 horizontal overflow. Dark class applied 60/62 at first: both misses were `/profile`, because its theme toggle reads a second key (`axentra-theme-mode`). Harness fixed to set both keys; profile re-captured dark (2/2). Not an app defect |

## Batches

| Batch | Status | Commit |
| --- | --- | --- |
| 00 Discovery & baseline | done | `eda23e6c` |
| 01 Design system foundation | done | `49197edb` |
| 02 Notifications & errors | done | `363fbd2f` |
| 03 Driver interface | done | `194ab4f7` |
| 04 Admin / super admin | done | `7ce625fa` |
| 05 Perf, a11y, governance, docs, staging | done | `bb2a4ade`, `45ef40d4` |

## Batch 01 — design system foundation (done)

- Palette adopted from the plan; minimal AA adjustments: success `#087F5B`→`#066F50` (`162 90% 23%`), warning
  `#87600F`→`#825B0D` (`40 82% 28%`). All others exact. Dark families calibrated separately (not inverted).
- Each family (success, warning, destructive, info, **neutral** new) now has base, `-foreground`, `-soft`,
  `-border`, `-strong`; Tailwind: `bg-success-soft`, `border-warning-border`, `text-info-strong`, … Existing class
  names unchanged (backwards compatible).
- `src/lib/statusTones.ts`: pure application-wide tone map (jobs, MOT, uploads, expenses, invoices, abort,
  settlements) + `TONE_HEX` (print/PDF) + `TONE_CLASS` (theme-aware).
- `statusConfig.getStatusStyle` now derives colours from the tone map and returns `tone`. Job badge changes:
  NEW/READY green/blue → neutral, ASSIGNED green → info, IN PROGRESS orange-brown → info, COMPLETED purple →
  success, ABORTED orange-brown → neutral, CANCELLED stays crimson, FAILED (unlabelled) neutral → crimson.
- 15 on-screen badge sites switched from inline hex to `data-status-tone` (theme-aware CSS); printed POD keeps hex.
- `StatusPill`: token tones, `size` compact/standard, `surface="dark"`, default tone icons.
- Typography/spacing: existing type-scale tokens kept (`text-caption…display`); no indiscriminate resizing.

## Batch 02 — notifications and errors (done)

Findings → fixes:
- `TOAST_LIMIT = 1`: any new toast instantly replaced the current one, so errors could vanish under the next
  message. → limit 3, newest nearest the top edge; dismissed toasts leave state after 1s (was ~16 min).
- Every toast auto-dismissed at Radix's 5s default. → severity durations (`TOAST_DURATION`): default/success 4s,
  info 5s, warning 7s, error 8s, progress/offline/critical until dismissed or updated. Callers' explicit
  `duration` still wins.
- No duplicate guard. → an identical open toast (same variant + title + description) is not stacked again.
- 14 toasts showed raw `error.message` (DB/network/runtime text), plus composed messages that embed raw text.
  → `src/lib/userFacingError.ts`: `toUserMessage` / `sanitizeErrorText` replace only technical clauses
  (connection / session / permission / server wording) and keep app-written recovery guidance. Original
  text goes to `console.warn`. **Decision:** not written to `client_logs`, to avoid new production DB writes.
  Bug found by tests and fixed: "Receipt upload failed" matched the Safari network text "load failed".
- Close button hidden until hover and unlabelled. → permanently visible, `aria-label="Dismiss notification"`.
- Variants added: success, info, warning, destructive, progress, offline, critical; tinted icon container;
  only `critical` has a tinted surface. Errors/warnings/offline announce assertively, routine news politely.
- Placement: one top placement on every device, `env(safe-area-inset-top)` aware; top-right ≤420px from `sm`.
  Rationale: the bottom of the screen holds the bottom nav, sticky primary CTAs and the keyboard. Known
  trade-off: a toast can briefly overlap the page header or the top of the full-screen signature editor.
- Sonner: mounted but unused (0 callers). Kept, restyled to the same standard (top-right, safe-area offset,
  semantic borders, close button). No migration.
- Behaviour audit: no toasts fire on merely opening a screen (7 `useEffect`-adjacent hits all user-triggered).
  Success toasts checked: expense "Saved" fires only after the row and every receipt upload; queued resend
  "Submission sent." only after `drainOne` succeeds; local drafts already say "on this device". Queued photos
  toast now uses `info` (not success). 19 confirmed-success / local-save toasts given `success` / `info`.

## Batch 03 — driver interface (done)

- Driver notes (inspection, pickup + delivery): own card with cobalt icon tile, visible label **"Driver notes"**
  (now the field's accessible name; test updated from "Notes"), "Optional" chip, helper text linked via
  `aria-describedby` ("Shown on the report" — verified: POD prints pickup/delivery notes), 112px textarea,
  resize-y, brand focus ring. No validation, field, limit, draft or permission change.
- Populated notes: review step and job detail use `DriverNote` (from the earlier pass). Internal driver-profile
  notes (`DriverProfileForm`, `UserDetailEditor`) deliberately untouched and kept separate.
- Persistence verified by new tests: restore from saved draft shows the note; editing autosaves to
  `axentra.draft.pickup:<job>` after the 500ms debounce.
- Upload statuses (`QueuedSubmissionsSection`, `PhotoUploadsStatusGroup`): raw blue/indigo → `uploadTone`
  (queued/submitting = info, will retry = warning, needs attention = crimson).
- Digital ID info note: raw blue/slate → info tokens. The navy ID card itself is a branded artefact (exception).
- Role badges: raw violet/blue → brand accent / primary tokens (identity, not status).
- Expenses: no approval status is displayed anywhere today; `expenseTone` is ready for when it is.
- After screenshots (124/124, 0 errors, 0 overflow) reviewed for job detail, driver home, uploads, digital ID in
  light + dark: MOT card champagne, READY neutral, IN PROGRESS blue, DVLA error has an icon, dark-mode pills
  now follow the theme. Note: fixture job order is time-of-day dependent, so home screens show different jobs.

## Batch 04 — admin, super admin and customer portal (done)

- Command Center KPIs aligned to the status map (display only; counts, queries and links unchanged):
  - Jobs page: **Unassigned** crimson → neutral (an unassigned job is routine, not an error); **POD review**
    amber → info (a routine queue). Stale >24h stays warning, evidence gaps stay crimson.
  - Overview: **In transit** amber → info (in transit is blue in the map); **Unassigned** amber → neutral.
- Finance indicators checked against the map: invoice paid = green, overdue = crimson, due today = amber,
  sent = blue, draft/cancelled = neutral (InvoiceList, PortalInvoiceBadge already conform). Expense receipt
  warnings (missing receipt, receipts not uploaded) are genuine warnings and stay amber. No money logic touched.
- Customer portal: 21 hard-coded `#1E4FA8` classes plus `blue-50` → `primary` / `primary-soft` tokens; the
  invoices metric chip violet → brand accent. Before/after captures (fixture "many" scenario, 390 + 1440) are
  visually equivalent, as intended; dark mode now follows the theme. The decorative SVG illustration keeps
  its literal hex (justified exception).
- Digital ID page: grace-period (amber) and revoked (red) raw notes → warning / danger tokens; the
  "company contact number not configured" admin note → `text-warning`.
- Auth pages on the navy surface (Welcome, Reset password): yellow notice → amber, matching the dark-surface
  palette used by `StatusPill surface="dark"` and `InlineError surface="dark"` (justified dark-surface
  exception, like the emerald success panels there).
- Permissions/roles: no permission indicator uses status colour; role badges were handled in B03.
- Attention Center: critical/high filters use destructive tokens; medium renders as a grey secondary chip and
  low as an outline chip (verified in the super-attention capture), so routine items are not over-alarmed.
  No change needed.
- Tooling note: two Vite dev servers sharing one `node_modules/.vite` cache produced a blank page ("Invalid
  hook call"); restarting with `--force` fixed it. Environment-only, not an app defect.

## Batch 05 — performance, accessibility, governance, docs (done)

- **Governance:** `src/test/colour-governance.test.ts` fails on any new raw palette class, arbitrary hex class
  or inline colour literal outside 13 justified, count-capped exceptions; it also fails when an exception is
  no longer needed. Mutation check: adding `bg-amber-100` to `JobCard.tsx` failed the test as intended; reverted.
- **Docs:** DESIGN_SYSTEM, STATUS_COLOUR_MAP, NOTIFICATION_STANDARD, MOTION_STANDARD, VISUAL_AUDIT_REGISTER,
  VISUAL_QA_CHECKLIST, VISUAL_CHANGELOG in this folder; `.claude/design-engineering.md` now points at them.
- **Responsive + accessibility sweep** (fixture data, 31 screens × 320/390/768/1024/1440 × light/dark):
  310/310 captured, 0 page errors, 0 horizontal overflow. Rendered status-pill contrast measured in the browser
  for every visible `data-status-tone` element: **760 pills, 0 below 4.5:1**. Icon buttons without a name:
  Global Attention refresh button → fixed (`aria-label`, icon `aria-hidden`, spinner `motion-safe`). The two
  other hits were checkboxes named by `<label for>` (probe false positive, probe fixed); re-check 0.
- **Bundle (vite build, same fake env):** CSS 136.3 KB → 135.1 KB raw (23.8 → 23.8 KB gzip); JS
  3.902 MB → 3.909 MB raw (+6.8 KB; gzip total 1.185 → 1.187 MB, +2.3 KB) for the tone map, error
  sanitiser and toast icons. Entry chunk unchanged (2.0 KB gzip).
- **Runtime (lab only):** production builds of `/login`, Chromium, 390px, 4× CPU throttling, 15 interleaved runs
  each, medians: FCP 652 → 612 ms, LCP 700 → 664 ms, long tasks 2 → 2 (350 → 300 ms). Differences are within
  run-to-run noise, so **no measurable change**. A 0.094 layout shift (login card growing once its content
  loads) appears intermittently in **both** builds: pre-existing, not introduced here, recorded for follow-up.
- **Motion:** toast and page transitions animate only transform/opacity; reduced motion removes them. 120Hz
  smoothness cannot be measured here (no high-refresh hardware) and a web app cannot force 120Hz; see
  MOTION_STANDARD.md.

## Staging deployment and CI

- `main` merged in again (`e9a3ef23`: #234 build stamp, #236 MOT Compliance V2), clean; 291 files / 2955 tests pass.
- Branch-scoped Vercel **preview** variables created for `deploy-preview/axentra-visual-refinement`, copied from
  `deploy-preview/staging` (staging URL, staging publishable key, `VITE_APP_ENV=staging`, Digital ID V2 flag).
  Vercel only accepts branch-scoped variables for an existing branch, so the branch was first pushed at
  `7ce625fa` (with no variables, the build check refuses any preview, so nothing could target production;
  Vercel built nothing for that push), then fast-forwarded to `e9a3ef23`.
- Deployment `dpl_GfYcvKTXLrCuhif9uD1erfqxdECy` **READY**; `/login` serves 200. Built `client` chunk verified to
  target staging (`mfedxybzajdgavzmajkl`, `appEnv: "staging"`, fail-closed check present); CSS hash identical to
  the local build of this branch. A 23-hour Vercel share link was created for the smoke test.
- Browser smoke test on the preview, after the owner allowed the branch alias host: `/login`, `/forgot-password`
  and 404 at 390px and 1440px all render, with 0 page errors and 0 overflow. The only Supabase host contacted was
  `mfedxybzajdgavzmajkl` (staging).
- PR #237 (not merged). CI on `e9a3ef23`: validate ✅, SonarCloud ✅, SonarQube ✅, conditions ✅; Retina brand
  QA `capture` ❌. Cause: the capture decoded plate images before the plates rendered, so a late plate measured
  `naturalWidth 0` (flaky: locally 1 of 2 runs failed on a different page). Fixed in `45ef40d4` by decoding
  after the plates appear, with assertions unchanged; 3 of 3 local runs pass.

## Test log

| When | Command | Result |
| --- | --- | --- |
| Prior pass (pre-merge) | `npm test` | 281 files / 2806 tests passed |
| Prior pass | `npm run typecheck`, `npm run build` | pass |
| B00 (branch after merging `main`) | `npx vitest run` | 285 files / 2872 tests passed, 0 failed, 0 skipped |
| B01 | `npm run typecheck` | pass |
| B01 | `npx vitest run` | 287 files / 2921 tests passed (new: semantic-tokens-contrast 20, status-tones 29) |
| B01 | `npx eslint` on touched files | 10 problems before and after (all pre-existing); new files clean |
| B02 | `npx vitest run` | 288 files / 2942 tests passed (new: notification-standard 21) |
| B02 | `npx eslint` touched files | 37 before / 37 after (pre-existing) |
| B03 | `npx vitest run` | 288 files / 2945 tests passed (+3 driver-notes tests) |
| B03 | `npx eslint` touched files | 13 before / 13 after (pre-existing) |
| B04 | `npm run typecheck` | pass |
| B04 | `npx vitest run` | 288 files / 2945 tests passed |
| B04 | `npx eslint` touched files | 0 problems |
| B05 | `npm run typecheck` | pass |
| B05 | `npx vitest run` | 289 files / 2949 tests passed (new: colour-governance 4) |
| B05 | `npx eslint` touched files | 1 before / 1 after (pre-existing `any` in AttentionFilters) |
| B05 | screenshot sweep 5 widths × 2 themes | 310/310, 0 errors, 0 overflow, 760 pills ≥ 4.5:1 |
| B05 governance mutation | raw class added to JobCard | test failed as intended; reverted |
| B01 mutation check | success token set back to unadjusted 26% L | contrast test fails (4.497 < 4.5) as intended; value restored |

## Known limitations (running)

- No physical iOS device, installed PWA or 120Hz hardware in this environment: those checks remain outstanding
  and must be done by a person. Browser automation is Chromium only.
- Pre-existing: intermittent 0.094 CLS on `/login` (card height changes after content loads) in both builds.
- Authenticated staging smoke tests need a staging fixture account; if unavailable, only unauthenticated screens
  are smoke-tested on staging.

## Rollback

All work is on `feat/axentra-visual-refinement-v1`; nothing reaches production until an owner-approved merge to
`main`. To roll back after a merge: `git revert -m 1 <merge-commit>` on a branch, PR, owner-approved merge.
A `deploy-preview/*` staging branch can simply be deleted.
