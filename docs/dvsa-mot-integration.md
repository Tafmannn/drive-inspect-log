# DVSA MOT history release notes

The existing staff-gated `vehicle-lookup` function now returns an additive `motHistory` field with independent source status; the former DVLA compliance fields remain DVLA-only. No migration, dependency or production deployment is required to review this branch.

## Configuration and verification

Server-side secrets only: DVSA_API_KEY, DVSA_CLIENT_ID, DVSA_CLIENT_SECRET, DVSA_SCOPE, DVSA_TOKEN_URL. Add separately to the isolated staging project for a live smoke test; never copy into a browser build, local tracked file, log or chat. Test a vehicle you are authorised to look up. Verify that the results match the official MOT service; verify both providers' independent error states and the staff/portal gate. No live lookup was attempted in production.

Official API: https://documentation.history.mot.api.gov.uk/mot-history-api/api-specification/ and https://documentation.history.mot.api.gov.uk/mot-history-api/authentication/.

The client caches bearer tokens in the Edge isolate only, deduplicates in-flight lookups and backs off on rate limits. No persistent vehicle-history cache is introduced until the applicable DVSA retention and usage terms have been confirmed. Previously displayed information remains in the mounted UI with its retrieval time; offline reload cannot retrieve a record. Source outages must never be interpreted as confirmed pass, fail, exemption, or roadworthiness. Mileage anomalies are review prompts, not accusations.

## Release and rollback

Run local tests, typecheck, lint comparison, build, and staging smoke test first. Production release must be explicitly approved and follow the repository's main-only release workflow. Deploy the backward-compatible Edge Function before the frontend. Roll back via a reviewed revert of the corresponding integration commit on main and the normal production function-release workflow. No database rollback is needed. Do not remove or log the DVLA or DVSA secrets during rollback.
