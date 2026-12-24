# Notification and error standard

One notification system: the Radix toast (`src/hooks/use-toast.ts`, `src/components/ui/toast.tsx`,
`src/components/ui/toaster.tsx`). Sonner is mounted and styled to the same standard, but nothing calls it.
Tests: `src/test/notification-standard.test.tsx`.

## Placement

- Top of the screen on phones (full width, under the safe-area inset), top-right on wider screens
  (max 420px). Notifications never cover the bottom navigation or the primary action bar.
- At most 3 visible at once; newest first.
- Identical open notifications (same variant, title and description) are not repeated.

## Variants and timing

| Variant | Use | Icon chip | Auto-dismiss |
| --- | --- | --- | --- |
| default | neutral confirmation | none | 4s |
| success | an action confirmed by the server | green check | 4s |
| info | something saved locally / informational | blue info | 5s |
| warning | it worked, but something needs attention | amber triangle | 7s |
| destructive | an action failed | crimson cross | 8s |
| progress | ongoing work | spinner (motion-safe) | stays until replaced |
| offline | connection lost | slate wifi-off | stays until dismissed |
| critical | blocking problem | crimson shield, tinted card | stays until dismissed |

Callers can override `duration`. Every notification has a visible close button (`aria-label="Dismiss
notification"`) and can be swiped away.

## Look

A card (`bg-card`, semantic border, layered `--shadow-alert`) with a 32px tinted icon chip, a bold title and
a foreground description. Errors are not solid red slabs: the crimson appears in the border, the icon chip
and (for critical) the title.

## Error wording

- Say what happened and what to do next, in plain English: "Couldn't save the job. Check your connection
  and try again."
- Never show raw database errors, stack traces, SQL, status codes or internal ids. Destructive and critical
  string descriptions pass through `sanitizeErrorText` (`src/lib/userFacingError.ts`), which replaces only the
  technical clause and keeps any recovery guidance. The original text goes to `console.warn` for debugging.
- Recognised classes: connection, permission, session expired, server. Use `toUserMessage(err)` when building
  a message from a caught error.

## Inline errors

Use `InlineError` (ui-kit) for errors tied to a place on the screen:

- `variant="banner"` for save, load and send failures (soft crimson card, accent bar, icon, optional title).
- `variant="field"` under a single input.
- `surface="dark"` on the fixed navy auth screens.

A toast tells you something happened; an inline error stays on screen until the problem is fixed.
