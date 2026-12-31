# Engineering decisions

One line each; the reasoning is in the source. Add a row only for a choice someone might otherwise undo.

| # | Decision | Why | Status | Source |
|---|---|---|---|---|
| D-01 | One operations UI for admin and owner, not two | Two copies drifted apart and caused a defect | IMPLEMENTED | `docs/admin-audit/01-architecture.md` |
| D-02 | Vercel deploys only `main` and `deploy-preview/*` | Routine branches used up the deployment allowance | IMPLEMENTED | `docs/deployment-control.md` |
| D-03 | Tests start from an approved copy of production's schema | Production has objects no migration creates | IMPLEMENTED | `docs/staging/STAGING-RECOVERY-REPORT.md` |
| D-04 | The dev server refuses production | `.env` names production, and the app writes data | IMPLEMENTED | `src/lib/supabaseTarget.ts` |
| D-05 | `.env` is committed, with public values only | Builds need the URL and publishable key | IMPLEMENTED | `.gitignore` |
| D-06 | Lovable is no longer used to build Axentra | Owner's decision, 20 November 2026 | APPROVED | `docs/security/HARDENING-2026-11-20.md` (M1) |
| D-07 | Free tools only; no paid service without approval | Owner's preference | APPROVED | `docs/free-tier-staging.md` |
| D-08 | npm and `package-lock.json` are the only package source | CI and Vercel both install from it | IMPLEMENTED | `.github/workflows`, Vercel build log 30 December 2026 |
| D-09 | `AGENTS.md` holds the shared rules and `CLAUDE.md` imports it | Codex doesn't read `CLAUDE.md`, so rules kept there reached only one assistant | IMPLEMENTED | this setup |
| D-10 | The local backend uses its own project id, a marker and production's Postgres version | It can't be confused with staging or production | TESTED | `scripts/dev/local-stack.sh` |
| D-11 | Permission overrides: enforce one key at a time | Removing the editor would break `pod.view` | PROPOSED | `docs/admin-audit/07-roadmap.md` (R-03) |
| D-12 | Claude Code runs only named, harmless project commands without asking. Forced pushes, merges and anything aimed at Vercel or hosted Supabase always ask | Fewer prompts without blanket approval | IMPLEMENTED | `.claude/settings.json` |
| D-13 | Command-line calculators use `scripts/vite-node.config.mjs`, not the app's config | The app's config refuses production, which stopped the offer calculator | TESTED | `src/test/dev-tooling.test.ts` |
| D-14 | Remove `bun.lock` | It installs a different app from the one tested | PROPOSED, owner to decide | [KI-4](KNOWN_ISSUES.md) |
