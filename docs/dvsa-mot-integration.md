# DVSA MOT History integration — activation runbook

Prepared as an opt-in extension of the existing authenticated staff-only DVLA vehicle lookup. No database migration or new client dependency. DVLA stays the source for tax and existing MOT compliance status. DVSA supplies supplementary model, first-MOT due date and historical test evidence.

## Before enabling

1. Register at https://documentation.history.mot.api.gov.uk/mot-history-api/register and obtain credentials.
2. In the staging Supabase project only, use Edge Function Secrets (not frontend environment variables or GitHub). Set:
   - DVSA_API_KEY
   - DVSA_CLIENT_ID
   - DVSA_CLIENT_SECRET
   - DVSA_TOKEN_URL (exact Microsoft Entra token URL from DVSA)
   - DVSA_SCOPE (https://tapi.dvsa.gov.uk/.default)
   - DVSA_ENABLED=false initially
3. Review the current official API specification at https://documentation.history.mot.api.gov.uk/mot-history-api/api-specification/ and authentication at https://documentation.history.mot.api.gov.uk/mot-history-api/authentication/. Confirm the exact new-vehicle due-date field and actual response types against live staging fixtures before enabling production.
4. Run frontend typecheck, lint, production build, full Vitest regression suite, and Deno/Edge Function checks. Deploy only to staging after approval.
5. Enable DVSA_ENABLED=true on staging. Verify CE75 YXO, a known valid MOT, an expired MOT, a vehicle with failed tests, a new registration without a first-test date, missing vehicles, different vehicle classes and NI records. Use actual provider results; never assume an expected date is correct.
6. Test disabled/unconfigured provider, expired token, quota, malformed responses, mismatched registration, and staff/portal authorisation. Ensure secrets and raw provider responses never appear in logs or browser payloads. Review latency and API use.
7. Verify model selection and draft persistence, existing DVLA workflows, collection/delivery compliance and offline behaviour. Obtain explicit release approval before deploying to production.

## Limits of this preparation

DVSA is queried after successful DVLA retrieval, not in parallel. DVLA failure still returns the original failure; DVSA-only fallback requires separate identity and form-flow validation. Historical data is not a substitute for a live legal or roadworthiness check. An explicit first due date is shown only with matching vehicle data, a fresh DVSA check and no contradictory DVLA MOT evidence. No automatic exemptions inferred from model year or plate. No persisted compliance audit trail, automated pre-collection rechecks, mileage discrepancy detection or full reconciliation is implemented in this preparation. Existing per-IP staff lookup limits remain in place.

## Rollback

Set DVSA_ENABLED=false on the affected environment to stop DVSA requests and preserve DVLA-only behaviour. If code rollback is needed, revert the feature commits as a unit and redeploy the previous approved frontend and vehicle-lookup function version. Never rotate or delete unrelated DVLA secrets.
