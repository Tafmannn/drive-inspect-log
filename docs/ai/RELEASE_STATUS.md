# Release status

Checked read-only on 31 December 2026.

| | Production | Staging |
|---|---|---|
| Supabase project | `lynkvfduzqdyvlzgriyh` (West EU, Ireland) | `mfedxybzajdgavzmajkl` (London) |
| Status | PRODUCTION VERIFIED: the app's commit and the database history match Git | STAGING VERIFIED: database history matches Git |
| App | https://axentra-app.vercel.app at `80c8d7f` (PR 287) | `deploy-preview/staging` branch; not checked |
| Postgres | 17.6.1.063 | 17.6.1.127 |
| Migrations | 184, latest `20261229230000`, same list as Git | The same 184, plus staging-only repairs and the unmerged `20261230230000_movex_intake` |
| Edge Functions | The same 26 names as Git, all updated just after that release, plus one leftover ([KI-9](KNOWN_ISSUES.md)). Contents not compared | Not checked |

"Verified" covers what is deployed. No feature was exercised in production during this check.

## Unknown

- The `app_settings` feature switches in production (Maps, Vision, Evidence V2, Driver Pay, cloud storage).
- Whether background invoice emails are switched on in production.
- When staging was last backed up, and whether a restore of the latest backup works.
- Behaviour on a real iPhone for this release.

## How a release happens

1. The owner approves a merge to `main`.
2. Vercel builds and publishes the app.
3. Supabase's GitHub integration applies new migrations and Edge Functions about a minute later ([KI-1](KNOWN_ISSUES.md)).

So a merge is a full production release, database included. Runbook and rollback: `docs/deployment-control.md`.

After a release, update this page from the live systems, not from the pull request.
