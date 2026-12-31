# Handover

The current handover only: replace it, don't add to it. History is in Git. Start from
`node scripts/dev/handover.mjs "Task name"`, which fills in the Git facts.

## Current

```
TASK: Development environment and shared knowledge
OWNER: Claude Code
STATUS: TESTED on Linux. Not yet run on the MacBook. Pushed for review; not merged or deployed.
BRANCH: claude/inspiring-shannon-nseewj
BASE COMMIT: 80c8d7fc (main)
LATEST COMMIT: the tip of the branch (git log -1)

OBJECTIVE:
One safe, repeatable way to set up, run and check Axentra, shared by Claude Code and Codex.

COMPLETED:
- scripts/dev: readiness check, checks in one command, local backend, safe app start, handover
- AGENTS.md as the one shared source; CLAUDE.md imports it; docs/ai added
- Repaired: the local SQL rehearsal (its image lacked pg_cron) and the offer-check skill (blocked by the dev-server guard)
- Corrected: README, .env.example, TESTING.md section 10, the release steps in docs/deployment-control.md
- Narrow Claude Code permissions in .claude/settings.json

FILES CHANGED: git diff --stat origin/main...HEAD. No app code, migration or Edge Function changed.

TESTS EXECUTED / TEST RESULTS: see "Test baseline" in CURRENT_STATE.md

KNOWN LIMITATIONS:
- Real iPhone, live providers and production features were not exercised.
- The local backend has no Edge Functions.

OUTSTANDING WORK: KNOWN_ISSUES.md. KI-1 and KI-2 need the owner.

DEPLOYMENT STATUS: nothing deployed. Production and staging were only read.

NEXT ACTION: on the MacBook, run node scripts/dev/doctor.mjs, then node scripts/dev/check.mjs.
```
