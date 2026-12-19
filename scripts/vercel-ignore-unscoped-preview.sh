#!/usr/bin/env bash
# Vercel "Ignored Build Step" (vercel.json ignoreCommand). Exit 0 = skip the
# build, exit 1 = build.
#
# A deploy-preview/* branch inherits the production Supabase settings unless
# branch-scoped preview variables point it at staging. Refuse to build such a
# preview until VITE_SUPABASE_URL is the staging project, so a new preview
# branch can never come up against the production database. main and every
# other branch keep their normal behaviour (deploymentEnabled decides).
STAGING_REF="mfedxybzajdgavzmajkl"
case "${VERCEL_GIT_COMMIT_REF:-}" in
  deploy-preview/*)
    case "${VITE_SUPABASE_URL:-}" in
      *"$STAGING_REF"*) echo "preview scoped to staging: building"; exit 1 ;;
      *) echo "SKIP: ${VERCEL_GIT_COMMIT_REF} has no branch-scoped staging Supabase settings"; exit 0 ;;
    esac ;;
  *) exit 1 ;;
esac
