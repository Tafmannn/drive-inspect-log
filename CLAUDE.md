# Axentra: Claude Code notes

@AGENTS.md

Everything above is shared with Codex and ChatGPT. Put shared rules there, and only Claude Code specifics here.

## Project skills (`.claude/skills`)

Load only what a task needs.

- `axentra-offer-check`: bid, accept or counter decision for a job or chain (`scripts/offer-check.ts`).
- `axentra-weekly-numbers`: read-only weekly KPIs via Supabase MCP (`weekly.sql`).
- `prospecting`: third-party PILOT (MIT, pinned; see its PROVENANCE.md); context in `.claude/product-marketing.md`.
- `ui-ux-pro-max`: UI design guidance.
- Mobile polish, motion, gestures and visual standards: `.claude/design-engineering.md` says which skill to use when.
  Third-party skills are pinned in `skills-lock.json`.

## Working economically

- Use `scripts/dev/check.mjs` rather than running tests, types and build separately; it prints one line per check.
- Search first and read the part you need. Never read `package-lock.json`, `bun.lock`, `src/integrations/supabase/types.ts`
  or `supabase/bootstrap/*.sql` whole.
- Do the work in one session. Subagents start cold and cost more, so use them only when the owner asks.
