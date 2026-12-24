# Motion standard

## What a web app can and cannot do

A web page cannot make a display run at 120Hz. On a 120Hz screen (ProMotion iPhones and iPads, many Android
phones, high-refresh monitors) the browser draws as often as the screen asks, as long as each frame is ready
in time (about 8.3ms at 120Hz). The "120Hz feel" is therefore about never missing a frame: animating only
cheap properties, keeping animations short, and doing no layout work while they run. It has to be confirmed
on real hardware; this environment has none.

## Rules

- Animate only `transform` and `opacity` (composited). The toast uses `transition-[transform,opacity]`.
  No animated `width`, `height`, `top`, `box-shadow` or `filter`.
- Durations: 100–150ms for press and hover feedback, 200ms for entrances (page enter, toast in), at most
  300ms for anything larger. Exits are faster than entrances.
- Easing: `ease-out` for entrances, so motion starts fast and settles.
- Page entrance: `.page-enter` (fade plus 8px rise, 200ms), once per navigation; it never replays on refetch.
- New spinners use `motion-safe:` (the toast progress spinner does); `prefers-reduced-motion: reduce` turns
  off page entrances and the toast slide. Information is never carried by motion alone.
- No looping decorative animation on working screens (driver flows, Command Center).
- Use `will-change` only during an active gesture, never permanently.

## Verifying

Chromium DevTools → Performance → record an interaction with 4× CPU throttling: no long tasks over 50ms
during the animation and no layout or paint in the animated frames. Then check on a 120Hz device that
scrolling, toasts and sheets look smooth. See `VISUAL_QA_CHECKLIST.md`.
