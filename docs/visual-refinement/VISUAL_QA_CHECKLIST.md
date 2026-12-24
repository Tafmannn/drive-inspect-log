# Visual QA checklist

Use before merging any visual change. Automated items run in CI (`npm test`); the rest need a person.

## Automated

- [ ] `npm test`: includes `semantic-tokens-contrast` (WCAG AA in both themes), `status-tones` (status map),
      `notification-standard` (toast variants, timing, sanitising) and `colour-governance` (no new raw colours).
- [ ] `npm run typecheck`, and `npx eslint` on the files you touched (add no new problems).
- [ ] Screenshot sweep (fixture data only, nothing reaches Supabase):
      `VITE_ENABLE_AUTH=false VITE_SUPABASE_URL=http://fake-supabase.test VITE_SUPABASE_PUBLISHABLE_KEY=fake-key npx vite --host 127.0.0.1 --port 8080`
      then `NODE_PATH=$(npm root -g) SHOTS_OUT=<dir> SHOTS_WIDTHS=320,390,768,1024,1440 node scripts/mobile-viewport/visual-refinement-shots.cjs`.
      It reports page errors, horizontal overflow, rendered status-pill contrast below 4.5:1 and icon
      buttons without a name.

## By eye (light and dark)

- [ ] Status colours follow `STATUS_COLOUR_MAP.md`; routine waiting is neutral, not amber.
- [ ] No orange, no saturated red slabs, no raw palette colours on themed surfaces.
- [ ] Notifications appear at the top, clear of the bottom nav, with an icon chip and a close button.
- [ ] Error messages are plain English with a next step, with no codes or raw database text.
- [ ] Driver notes card is visible in pickup and delivery, with the "Optional" chip and helper text.
- [ ] Text does not truncate badly at 320px; nothing scrolls sideways.
- [ ] Focus rings are visible (Tab through the screen).

## Devices (manual, cannot be automated here)

- [ ] iPhone Safari and installed PWA: safe areas, notch, status bar colour, toasts below the notch.
- [ ] Android Chrome, dark mode on: the light theme is not force-darkened.
- [ ] A 120Hz device: scrolling, toasts, sheets and page transitions show no visible stutter.
- [ ] Reduced motion turned on: no page entrance animation, no toast slide, toast spinner static.
- [ ] Screen reader (VoiceOver/TalkBack): notifications are announced; status pills read as text.
