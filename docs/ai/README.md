# Shared engineering knowledge

For Claude Code, Codex and ChatGPT, and for whoever maintains Axentra. The rules are in the root `AGENTS.md`;
these files hold the facts behind them. **The repository is public**, so nothing confidential goes here.

Open only the file that answers your question:

| Question | File |
|---|---|
| What is Axentra, and what is it built with? | [PROJECT_CONTEXT](PROJECT_CONTEXT.md) |
| What works today, and how do we know? | [CURRENT_STATE](CURRENT_STATE.md) |
| Where is the code for…? | [ARCHITECTURE](ARCHITECTURE.md) |
| What must never break? | [BUSINESS_RULES](BUSINESS_RULES.md) |
| Why is it done this way? | [DECISIONS](DECISIONS.md) |
| Who is working on what? | [ACTIVE_TASKS](ACTIVE_TASKS.md) |
| Where did the last person stop? | [HANDOVER](HANDOVER.md) |
| Is this a known problem? | [KNOWN_ISSUES](KNOWN_ISSUES.md) |
| Which checks do I run? | [TESTING](TESTING.md) |
| What is live in production and staging? | [RELEASE_STATUS](RELEASE_STATUS.md) |
| How do I run it on my computer? | [DEVELOPMENT_SETUP](DEVELOPMENT_SETUP.md) |
| How do I rebuild a lost or new computer? | [RECOVERY](RECOVERY.md) |
| Drive, automation and SaaS plans | [FUTURE_INTEGRATIONS](FUTURE_INTEGRATIONS.md) |

## Keeping it true

- After a task, update only the files your change made wrong. Most tasks touch none, or just ACTIVE_TASKS and HANDOVER.
- Link to an authoritative document instead of copying it. If two disagree, the code and the live system win; fix the text.
- Give each claim a status, and evidence with a date. "Merged" is not "live", and "written down" is not "built".

`PROPOSED` · `APPROVED` · `IN DEVELOPMENT` · `IMPLEMENTED` (code exists) · `TESTED` (automated tests pass) ·
`STAGING VERIFIED` · `PRODUCTION VERIFIED` · `SUPERSEDED` · `UNVERIFIED`
