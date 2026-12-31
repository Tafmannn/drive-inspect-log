# Axentra: instructions for every coding assistant

These rules apply to ChatGPT, Codex, Claude Code and any other assistant changing this repository.
This file is the shared source. `CLAUDE.md` imports it and adds only what is specific to Claude Code.

Axentra is a UK vehicle-movement app: React, Vite, TypeScript and shadcn, with Supabase (Postgres, RLS, Edge
Functions in `supabase/functions`), deployed by Vercel. The only repository is `Tafmannn/drive-inspect-log`.
**It is public**: never commit customer data, secrets or anything confidential.

## Starting a task

1. Pin down the outcome asked for, and do only that.
2. Check `docs/ai/ACTIVE_TASKS.md` and open pull requests for overlapping work.
3. Check the branch and the environment: `node scripts/dev/doctor.mjs`.
4. Open only what the task needs, using the index in `docs/ai/README.md`. Don't read every document, and don't
   repeat a full audit: reuse what is recorded there.
5. Reuse existing code. Make the smallest complete change, with tests for the behaviour that changed.
6. Verify it, then update only the documents it makes wrong. Hand over with `node scripts/dev/handover.mjs`.

## Commands

| Need | Command |
|---|---|
| Is this computer ready? (read only) | `node scripts/dev/doctor.mjs` |
| Install packages | `npm ci`. Use npm only; `bun.lock` is out of date. |
| Check while working | `node scripts/dev/check.mjs --quick` |
| Check before a pull request | `node scripts/dev/check.mjs` (types, all tests, build, lint on changed files) |
| Run the app safely | `scripts/dev/local-stack.sh start`, then `node scripts/dev/app.mjs local` |
| Test migrations and SQL | `bash scripts/free-tier/rehearse-baseline-local.sh` |

Plain `npm run dev` refuses to start, on purpose: `.env` names production. Details: `docs/ai/DEVELOPMENT_SETUP.md`.

## Rules that protect the business

- **Production database: read only** unless the owner approves a specific change. Migrations go through
  `supabase/migrations`, and staging first.
- Keep staging and production separate. Never link the Supabase CLI to production.
- Money logic stays pure and unit-tested. **Never treat an unknown price or cost as zero.** Never rewrite issued
  invoices or settled pay.
- Never delete, overwrite or alter inspection evidence, signatures or photos, including unsent work on a phone.
- No customer or platform messages, job acceptance or payment actions without explicit owner approval.
- `.env` is committed on purpose: public URL and publishable key only. Never add a secret to it.
- Never disable, skip or weaken a test, a check or an access rule to get a pass. Report failures as they are.
- Business rules and where each is enforced: `docs/ai/BUSINESS_RULES.md`.

## Where things live

- Money: `src/features/invoicing` (`findAlreadyInvoicedJobs` is the duplicate-invoice guard), `src/features/accounts`
  (accountant pack, aged debtors, MTD periods), `src/features/driver-pay`,
  `src/features/control/hooks/useControlProfitabilityData.ts`.
- Pricing advice: `src/lib/pricingBrain.ts` (and `app_settings.pricing_defaults`). Offers: `src/lib/offerEvaluator.ts`.
- Attention Center: `src/features/attention/engine/exceptionEngine.ts` (pure, tested).
- Roles: `src/lib/roleModel.ts`; the database rules are in `supabase/migrations`.
- Everything else: `docs/ai/ARCHITECTURE.md`.

## Git

- Work on a task branch from up-to-date `main`: `claude/<task>`, `chatgpt/<task>`, `fix/<task>` or `feature/<task>`.
- One assistant per working tree. If Claude Code and Codex work at the same time, give each its own worktree:
  `git worktree add ../axentra-<task> -b claude/<task> origin/main`, then `npm ci` in it.
- Preserve work you didn't make: no `reset --hard`, forced push, stash drop or branch deletion without asking.
- Bundle related changes and check locally before pushing. Pushes are not a test loop.

## Deployment budget and release discipline

- **Merging to `main` is a production release of everything**: Vercel deploys the app, and Supabase's GitHub integration
  applies new migrations and Edge Functions to production about a minute later. Merge only as part of an explicitly
  authorised production release. Keep `main`'s Git integration enabled. Do not force-push `main`.
- Development branches must **not** create routine Vercel deployments. Automatic Vercel Git deployments are allowed on
  **main** (production) and `deploy-preview/<slug>` (explicit preview) only. Do not rename a routine development branch
  to `deploy-preview/` unless a preview was deliberately requested.
- To request a preview, create or update `deploy-preview/<slug>` using code that includes the current deployment policy
  from `main`, validate the changes, then push once per reviewable iteration. A preview is not a production release.
- Do not bypass branch rules by calling Vercel deploy/redeploy tools, CLI, REST APIs, deployment hooks or integrations
  without an explicit request to deploy. A coding or testing request is not automatically deployment authorisation.
- Before opening or merging a PR, run relevant tests, type checking and the Vite production build. Existing GitHub
  Actions release validation remains in effect.
- Never auto-deploy from an agent retry loop. On build failure, inspect logs and fix locally rather than repeatedly
  pushing speculative changes.
- A green front-end build is not proof that migrations were safely applied.
- Before any release, consider the remaining deployment quota. Do not claim a skipped/cancelled deployment restores quota.
- Changes to `vercel.json` deployment rules must preserve `main` production and deliberate previews, pass
  `node scripts/check-vercel-deployment-policy.mjs`, and state any rollout effects.

See `docs/deployment-control.md` for the runbook and rollback.
