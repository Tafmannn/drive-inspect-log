# Development setup

Tested on Linux with a 4-core machine. **Not yet run on the MacBook**: the scripts pass under the old bash that macOS
ships, and the database image has an Apple-silicon build, but the first Mac run still has to confirm it.

## 1. Folders

```bash
mkdir -p ~/Developer/Axentra/tools ~/Developer/Axentra/test-resources ~/Developer/Axentra/local-reports
```

The repository goes in `~/Developer/Axentra/drive-inspect-log`. If a copy already exists elsewhere, **don't clone over
it or move it** while it has unsaved work: run the check below inside it first. Keep the folder out of iCloud Drive,
Dropbox and Google Drive, which corrupt `node_modules` and Git data.

## 2. Tools

| Tool | Version | Why |
|---|---|---|
| Node.js | 22 (`.nvmrc`; at least 22.13) | Same as CI |
| npm | The one with Node 22 | `package-lock.json` is the only lockfile to use |
| Git, GitHub CLI | Current | |
| Docker (Docker Desktop, OrbStack or Colima) | Current, 7 GB free disk | Local backend and SQL tests |
| Supabase CLI | 3.8.0 tested | Local backend |
| `psql` | 16 or newer | Local backend and SQL tests |

pnpm, Yarn, Bun and the Vercel CLI aren't needed.

Read only; it says what is missing and gives the command for each gap:

```bash
node scripts/dev/doctor.mjs
```

Install packages. This never changes the lockfile:

```bash
npm ci
```

## 3. Run the app

`npm run dev` on its own refuses to start, because the committed `.env` names production. Use one of these.

**With real sign-in and made-up data**

```bash
scripts/dev/local-stack.sh start
```

```bash
node scripts/dev/app.mjs local
```

Open http://127.0.0.1:8080 and sign in as `driver@axentra.test`, `admin@axentra.test` or `owner@axentra.test`, password
`axentra-local-only`. Four made-up jobs are ready.

**Screens only, no Docker**

```bash
node scripts/dev/app.mjs fixture
```

Pages load without data, unless a script from `scripts/mobile-viewport` supplies it.

**Stop**: Ctrl-C for the app, then:

```bash
scripts/dev/local-stack.sh stop
```

This keeps the local data. `scripts/dev/local-stack.sh reset` deletes it, after asking.

## 4. Which backend am I using?

| | Local | Staging | Production |
|---|---|---|---|
| Address | `127.0.0.1:54321` | `mfedxybzajdgavzmajkl.supabase.co` | `lynkvfduzqdyvlzgriyh.supabase.co` |
| Identify it | `local-stack.sh status` proves the address and the `axentra-local-disposable` marker | Project name in the Supabase dashboard | Same |
| Data | Made up | Test data | Real customers |
| You may | Do anything | Change it with the owner's go-ahead | Read only |

- The dev server refuses production (`src/lib/supabaseTarget.ts`).
- Scripts that write refuse any database that isn't local and marked (`scripts/env-guard/target-guard.mjs`).
- `scripts/supabase-safe.sh` wraps the Supabase CLI and checks the target before a change.
- Never run `supabase link` against production, or `supabase db push` by hand.

## 5. Migrations

1. Add a file to `supabase/migrations`, dated **later than the newest one on `main`**.
2. Run `bash scripts/free-tier/rehearse-baseline-local.sh`. It must end with `REHEARSAL PASS`.
3. To try it in the app, run `local-stack.sh reset`, then `start`. A running stack doesn't pick up new migrations.
4. Staging next, then production through an approved release ([RELEASE_STATUS](RELEASE_STATUS.md)).

## 6. Claude Code and Codex together

One assistant per folder. Give each task its own worktree:

```bash
git worktree add ../axentra-<task> -b claude/<task> origin/main
```

Then run `npm ci` in it. Both can run checks at once; only one can use the local backend, and each app needs its own port
(`app.mjs local --port 8081`).

**Subscription sign-in.** In Claude Code, `/status` shows how you're signed in. If it shows an API key and not your Claude
plan, a variable such as `ANTHROPIC_API_KEY` is set and use is billed separately. Remove it from your shell profile, or
for one session run `unset ANTHROPIC_API_KEY`. `doctor.mjs` reports such variables by name only.

## 7. Troubleshooting

| Symptom | Do this |
|---|---|
| "refused" when starting the app | You ran `npm run dev`. Use `scripts/dev/app.mjs` |
| `npm ci` says the lockfile doesn't match | Someone changed `package.json` alone. Don't delete the lockfile; fix the branch |
| Port 54322 already in use | Run `local-stack.sh stop`; the SQL rehearsal uses the same port |
| Docker image download is blocked or limited | Put `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io` in front of the command |
| Supabase CLI isn't on PATH | Set `AXENTRA_SUPABASE_BIN` to its location |
| "the schema did not build" | Read the log it names, then `local-stack.sh reset` and `start` |
| Changes don't show in the browser | The installed app caches itself. Use a private window |
| Photo upload, lookups or email fail locally | Expected: the local backend has no Edge Functions |
