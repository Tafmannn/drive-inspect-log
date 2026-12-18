# Driver Pay staging preview

`deploy-preview/driver-pay` is a deliberate Vercel preview of the Driver Pay work
(PR #225 plus current `main`) built against **axentra-staging**
(`mfedxybzajdgavzmajkl`), never production.

- Vercel preview variables scoped to this branch only: `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_PUBLISHABLE_KEY` (staging publishable key), `VITE_APP_ENV=staging`,
  `VITE_DIGITAL_ID_V2_ENABLED=true`.
- `vercel.json` on this branch adds an ignored build step
  (`scripts/vercel-ignore-unscoped-preview.sh`): a `deploy-preview/*` build is skipped
  unless `VITE_SUPABASE_URL` is the staging project. The first push was skipped this
  way, before the branch variables existed.
- Staging has the Driver Pay migrations applied and `DRIVER_PAY_ENABLED=true`.
  Switch off: set `app_settings.DRIVER_PAY_ENABLED` to `false` on staging.
- Tear down: delete the branch and its four branch-scoped Vercel variables.
