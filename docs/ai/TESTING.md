# Testing

`TESTING.md` in the root is the by-hand checklist. This page says which automated check to run.

## What to run

| You changed | Run | Takes |
|---|---|---|
| Anything, while working | `node scripts/dev/check.mjs --quick` | about 30 s |
| Anything, before a pull request | `node scripts/dev/check.mjs` | about 2 min |
| One area | `npx vitest run src/test/<file>` | seconds |
| A migration or SQL test | `bash scripts/free-tier/rehearse-baseline-local.sh` | about 1 min |
| Driver, signature, damage or portal screens | `node scripts/dev/app.mjs fixture`, then a script in `scripts/mobile-viewport` | 1–2 min each |
| Sign-in, roles or access rules | `scripts/dev/local-stack.sh start`, then `node scripts/dev/app.mjs local` | first start is slower |
| Release tooling, Edge Function access | `node release-validation/run.mjs --skip=07,08,09,16` | about 1 min |
| `vercel.json` | `node scripts/check-vercel-deployment-policy.mjs` | instant |
| Before pushing | Gitleaks on your commits | seconds |

Times are from a 4-core machine. Full output of `check.mjs` is in `logs/dev-check/`.

## Which environment each check uses

| Check | Uses | Can it reach a real system? |
|---|---|---|
| Vitest, types, lint, build | Nothing outside the computer | No |
| `rehearse-baseline-local.sh` | A throwaway Postgres in Docker, removed afterwards | No |
| `app.mjs local` | The `axentra-local` backend | No |
| `app.mjs fixture` | A host that doesn't exist, with made-up answers | No |
| Release-validation suites 12 to 15 | Staging, with secrets held in GitHub | **Yes, staging**. Not run locally |
| `scripts/staging/regression` | Staging | **Yes, staging**. Only with the owner's go-ahead |

The local backend and the rehearsal both use port 54322, so run one at a time.

## Reporting results

- Say what passed, what failed and what didn't run. A skipped suite is "not run", never "passed".
- If a check already failed on `main`, say so and link [KNOWN_ISSUES](KNOWN_ISSUES.md).
- Never edit a test just to get a pass. If the test is wrong, explain why in the pull request.
- Automated checks don't replace a real iPhone for camera, offline and installed-app behaviour.
