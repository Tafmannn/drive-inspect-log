# Axentra design system — colour, status and surfaces

Visual refinement v1 (December 2026). This is the reference for *how things look*. It changes no business
logic, permissions, money rules or data.

Related: [STATUS_COLOUR_MAP](STATUS_COLOUR_MAP.md) · [NOTIFICATION_STANDARD](NOTIFICATION_STANDARD.md) ·
[MOTION_STANDARD](MOTION_STANDARD.md) · [VISUAL_QA_CHECKLIST](VISUAL_QA_CHECKLIST.md) ·
[VISUAL_CHANGELOG](VISUAL_CHANGELOG.md) · [VISUAL_AUDIT_REGISTER](VISUAL_AUDIT_REGISTER.md)

## Brand foundation

- **Navy** is the structure: headers, hero surfaces, auth screens, the Digital ID card.
- **Cobalt** (`primary`, light `219 70% 39%` ≈ #1E4FA8) is the action and focus colour.
- **Accent** (deep violet, `accent`) is reserved for identity (super admin role, invoice metric icon). It is
  never used for status.
- Status colours are calm and slightly desaturated, so navy and cobalt stay dominant. Amber is a muted
  champagne, not orange. Red is a refined crimson.

## Semantic tokens

Defined as HSL channels in `src/index.css` (`:root` and `.dark`), mapped in `tailwind.config.ts`. Each status
family has the same five members:

| Family | Class stem | Light base (text / solid) | Light soft surface | Dark base |
| --- | --- | --- | --- | --- |
| Success | `success` | `162 90% 23%` #066F50 | `148 45% 94%` #EAF7F0 | `158 58% 50%` |
| Warning | `warning` | `40 82% 28%` #825B0D | `44 73% 94%` #FBF5E5 | `40 72% 62%` |
| Danger | `destructive` (soft: `danger-soft`) | `353 67% 42%` #B42335 | `355 76% 97%` #FDF0F1 | `354 82% 69%` |
| Info | `info` | `214 65% 40%` #245DA8 | `212 71% 96%` #EDF4FC | `214 88% 68%` |
| Neutral | `neutral` | `218 15% 41%` #596579 | `214 30% 95%` #F0F3F7 | `215 20% 65%` |

Members of each family: `DEFAULT` (text, icon, solid fill), `foreground` (text on the solid fill), `soft`
(tinted surface), `border` (outline for soft surfaces), `strong` (hover/pressed of the solid fill).
In dark mode the soft surface is the base colour at 16% alpha and the foregrounds are dark.

The approved plan palette was used as given except for two minimal AA adjustments (success #087F5B → #066F50,
warning #87600F → #825B0D), needed so the text colour clears 4.5:1 on its own soft tint and on a card. The
contract test `src/test/semantic-tokens-contrast.test.ts` enforces every pairing in both themes.

## How to colour a status

1. Pick the tone from the domain function in `src/lib/statusTones.ts` (`jobStatusTone`, `motTone`,
   `uploadTone`, `expenseTone`, `invoiceTone`, `abortTone`, `settlementTone`).
2. Render it one of three ways:
   - `data-status-tone={tone}` on a badge element (theme-aware CSS in `index.css`).
   - `TONE_CLASS[tone]` for soft background, base text and border classes.
   - `<StatusPill tone=…>` from the ui-kit (sizes `compact`/`standard`, optional icon, `surface="dark"`
     for the fixed navy surfaces).
3. Only print/PDF surfaces that cannot read CSS variables use `TONE_HEX[tone]`.

Never use raw palette classes (`bg-amber-100`, `text-red-600`) or arbitrary hex classes for state. The test
`src/test/colour-governance.test.ts` fails on new ones; the justified exceptions are listed there.

## Surfaces and depth

- Cards: `bg-card`, hairline `border`, navy-tinted layered shadow `--shadow-card`; headers `--shadow-header`;
  floating notifications `--shadow-alert`.
- Font smoothing is on (`-webkit-font-smoothing: antialiased`); tables use tabular numbers.
- Soft status surfaces carry text in `foreground` (or the base tone for short labels), never tinted grey on tint.

## Justified exceptions

The fixed navy surfaces (auth screens, portal hero, Digital ID card, brand header) look the same in both
themes, so they use literal colours. Each one is listed with its reason and a count cap in
`src/test/colour-governance.test.ts`.

## Driver notes

Optional driver notes have their own card in the inspection flow: a cobalt icon tile, a visible "Driver notes"
label (the field's accessible name), an "Optional" chip, helper text linked by `aria-describedby`, and a
112px resizable textarea. Notes that are filled in display through `DriverNote`.
