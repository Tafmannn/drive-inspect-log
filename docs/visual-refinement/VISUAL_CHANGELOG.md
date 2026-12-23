# Visual changelog — visual refinement v1

Branch `feat/axentra-visual-refinement-v1`, based on `main` at `46bdc859`. Visual only: no business logic,
money, MOT rule, permission, RLS, schema or feature-flag change.

## Added

- Semantic status families with five members each (base, foreground, soft, border, strong), including a new
  `neutral` family, in light and dark (`src/index.css`, `tailwind.config.ts`).
- `src/lib/statusTones.ts`: one tone map for jobs, MOT, uploads, expenses, invoices, aborts and settlements.
- `data-status-tone` theme-aware badge styling; `StatusPill` sizes, icons and dark-surface variant.
- Notification variants `success`, `info`, `warning`, `progress`, `offline`, `critical` with icon chips, timing
  per severity, a stacking limit of 3 and duplicate suppression.
- `src/lib/userFacingError.ts`: plain-English error classes and sanitising of technical text.
- `InlineError` (banner, field, dark surface) and `DriverNote`.
- Driver notes card in the inspection flow (label, Optional chip, helper text, larger field).
- Tests: `semantic-tokens-contrast`, `status-tones`, `notification-standard`, `colour-governance`, plus driver
  notes cases in `inspection-steps-ui`.
- Screenshot harness `scripts/mobile-viewport/visual-refinement-shots.cjs` (fixture data, 5 widths, 2 themes,
  status-pill contrast probe).
- Docs in `docs/visual-refinement/`.

## Changed

- Warning amber: rust-orange → muted champagne (#825B0D on #FBF5E5). Danger: → refined crimson (#B42335).
  Success: → deep green (#066F50). Info: cobalt (#245DA8).
- Job badges follow the status map (in progress blue, completed green, aborted and unassigned neutral).
- Toasts: top placement with safe-area inset; card style with semantic border; close always visible.
- Command Center KPIs: Unassigned neutral, POD review and In transit blue.
- Upload status colours: queued blue, retrying amber, needs attention crimson, synced green.
- Customer portal, role badges, Digital ID notes and auth notices moved to tokens or the dark-surface palette.
- About 17 confirmed-success toasts now use the success variant; local-only saves use info; "Invoice saved ✓"
  is now "Invoice saved".
- Navy-tinted layered shadows for cards, headers and notifications; font smoothing on.

- Merged with main's V2 job cards and dark theme: main's layout and logic kept, colour layer from this work.
  Dark theme uses V2 lightness with the calmer hues. READY stays neutral (owner decision); the unused
  green `.job-ready` rule was removed.
- Critical toast sits on an opaque card base so the translucent dark soft red never shows the page through.
- The staging badge gallery's demo READY label uses the neutral tone instead of hard-coded white/black.

## Not changed

- Status values, labels, transitions and admin overrides.
- Toast messages (none removed; destructive text is sanitised only where it contained technical detail).
- PDF/print output colours (still hex, now from `TONE_HEX`).

## Rollback

Revert the branch's commits (newest first) or the merge commit of its pull request. No migrations, data or
environment changes are involved, so a revert is complete on its own.
