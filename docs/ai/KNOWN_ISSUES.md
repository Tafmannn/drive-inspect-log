# Known issues

Confirmed on 31 December 2026 at `80c8d7f`. App findings already tracked elsewhere are not repeated:
`docs/admin-audit/03-findings.md`, `docs/security/HARDENING-2026-11-20.md` and `docs/driver-pay`.

## Release and access: need the owner

| ID | Severity | Issue | Evidence | Fix |
|---|---|---|---|---|
| KI-1 | High | **Merging to `main` changes the production database.** Supabase's GitHub integration applies new migrations and Edge Functions straight away, so the approval step in the release workflow is bypassed | All 26 functions were updated 52 seconds after the last deploy, while the release workflow was failing. Also `docs/driver-pay/BATCH-05-CONTINUATION.md`, `docs/admin-home/README.md` | Keep it and treat every merge as a full release, or turn off production deploys in Supabase → Integrations → GitHub |
| KI-2 | High | The "Production database and functions release" workflow has failed since 27 December: "Invalid access token" | Run 52654542666, step "Link production project" | Renew `SUPABASE_ACCESS_TOKEN` and set `SUPABASE_DB_PASSWORD` in the GitHub `production` environment |
| KI-3 | Medium | The weekly "Production migration drift" check is green but checks nothing | Its log says NOT EXECUTED | Add `PRODUCTION_READONLY_DB_URL` as described in `docs/deployment-control.md` |
| KI-4 | Medium | `bun.lock` is out of date: 157 packages differ from `package-lock.json`, including older major versions of the router, build tool and test runner | Compared both files | Delete `bun.lock` |

## Tests and tools

| ID | Severity | Issue | Reproduce | Fix |
|---|---|---|---|---|
| KI-5 | Medium | The browser test `acceptance.cjs` fails. The test is out of date, not the app: the job card's markup changed and signing now opens a full-screen sheet | `node scripts/dev/app.mjs fixture`, then run it as in `scripts/mobile-viewport/README.md` | Update its selectors and signature steps |
| KI-6 | Medium | `scripts/staging/seed-staging.sql` fails with `EXPENSE_ORG_MISMATCH` | Run it on the current schema (line 98) | Give the seeded expense the same organisation as its driver |
| KI-7 | Low | CI uses Node 22, Vercel builds with Node 24 | Vercel project settings | Pick one version for both |
| KI-8 | Low | `release-validate.yml` falls back from `npm ci` to `npm install`, which can hide a broken lockfile | Read the workflow | Use `npm ci` only |
| KI-9 | Low | Production still has the unused function `verify-gcs-upload-fix`, which isn't in Git | Supabase function list | Delete it when convenient |

## Limits that aren't defects

- The local backend has no Edge Functions or live updates, so photo upload, lookups and email can't be tried there.
- The local backend's ports are open to the local network (a Supabase CLI default). It holds made-up data only.
- The repository is public, so its security documents are too. Making it private may change free GitHub allowances.
