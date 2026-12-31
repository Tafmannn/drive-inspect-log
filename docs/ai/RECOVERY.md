# Recovery

How to get back to work on a new or repaired MacBook without any earlier conversation. Status: UNVERIFIED on a real Mac;
each command was tested on Linux.

## Have these before you start

Keep them in a password manager. Never put them in this repository.

- GitHub account with access to `Tafmannn/drive-inspect-log`, and its two-factor recovery codes.
- Claude and ChatGPT accounts.
- Only if you need to administer them: Supabase, Vercel, Google Cloud, Resend, and the domain provider.
- The passphrase for the encrypted staging backup.

Local development needs only GitHub. **No production secret is needed on the MacBook.** Production secrets live in
Supabase, Vercel and GitHub.

## Rebuild the workstation

1. Turn on FileVault and install macOS updates.
2. Install Apple's command-line tools (`xcode-select --install`) and Homebrew from https://brew.sh.
3. Install the tools:

```bash
brew install git gh node@22 libpq supabase/tap/supabase
```

```bash
brew link --force node@22 libpq
```

4. Install Docker Desktop, OrbStack or Colima, and open it once. Check its licence suits the business.
5. Sign in to GitHub with `gh auth login`, then get the code:

```bash
mkdir -p ~/Developer/Axentra && cd ~/Developer/Axentra && gh repo clone Tafmannn/drive-inspect-log
```

6. In the repository, run `node scripts/dev/doctor.mjs`, fix what it lists, then `npm ci`.
7. Prove it works:

```bash
node scripts/dev/check.mjs
```

8. Start the app as in [DEVELOPMENT_SETUP](DEVELOPMENT_SETUP.md).
9. Install Claude Code and Codex from their official pages and sign in **with your subscription**, not an API key.

## What a lost MacBook loses

Only work that was never pushed: local commits, stashes and unsaved changes. Push finished work the same day.
The local database holds made-up data and rebuilds itself.

If a MacBook is lost or stolen, sign it out of GitHub, Google, Supabase, Vercel, Claude and ChatGPT from another device.

## Recovering the live systems

| Lost or broken | Where to look |
|---|---|
| Bad app release | Rollback section of `docs/deployment-control.md` |
| Bad migration | `supabase/rollback`, only with the owner's approval and after checking it against live data |
| Owner locked out | `docs/admin-audit/08-break-glass.md` |
| Staging data | `docs/free-tier-staging.md`, `docs/staging/STAGING-RECOVERY-REPORT.md` |
| Production data | Supabase's own backups. **The plan, how far back they go and a test restore are UNVERIFIED: the owner should check** |
| Photos and PDFs | Not part of a database backup. Inspection photos are in Google Cloud Storage; PDFs, signatures and receipts are in Supabase Storage. **Whether either is backed up is UNVERIFIED** |
