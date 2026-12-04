# DVLA + DVSA vehicle lookup — integration notes

The staff-gated `vehicle-lookup` Edge Function calls two independent providers concurrently:

| Provider | Supplies | Module |
| --- | --- | --- |
| DVLA Vehicle Enquiry Service (VES) | make, colour, year, fuel, engine, **road tax status/due date**, **MOT status/expiry**, export/scrapped markers | `supabase/functions/_shared/dvlaVes.ts` |
| DVSA MOT History API | **model**, MOT test history (results, mileage, defects), recall flag where returned | `supabase/functions/_shared/dvsaMot.ts` |

`_shared/vehicleLookupCore.ts` combines them. Either provider may fail without hiding the other.

## Response contract (backward compatible)

- The existing top-level fields keep their DVLA-only meaning. `success: true` still means only that **DVLA** verified the vehicle. Older consumers are unaffected.
- The response adds `dvlaStatus`: `available | not_found | not_configured | auth_failed | rate_limited | unavailable | invalid_response | bad_request`.
- The response adds `motHistory.status`: `available | not_found | not_configured | auth_failed | rate_limited | unavailable | invalid_response`.
- Error codes: the existing `DVLA_UNAVAILABLE`, `DVLA_AUTH_FAILED`, `DVLA_INVALID_RESPONSE`, `DVLA_ERROR`, `Vehicle not found` and `INTERNAL` are kept. New codes: `DVLA_NOT_CONFIGURED` (previously reported as `DVLA_UNAVAILABLE`, which hid the cause) and `DVLA_RATE_LIMITED`.
- Provider failures return HTTP 200 with the codes above. Gate failures use 401/403, the IP throttle uses 429 and bad input uses 400.

## Vehicle identity and form autofill (`src/lib/vehicleIdentity.ts`)

- Make comes from DVLA when DVLA matches the registration, otherwise from DVSA. The model always comes from DVSA, because VES does not supply one. Model autofill therefore still works when DVLA is down.
- Makes are compared after normalisation (diacritics, hyphens and aliases such as `MERCEDES`/`Mercedes-Benz`, `VW`, `LANDROVER`). Models are matched to the job catalogue ignoring case and punctuation. A duplicated manufacturer prefix is stripped, and multi-word models such as `RANGE ROVER EVOQUE` are kept intact.
- If the providers report different makes, make and model are **not** filled and a review warning is shown. Colour differences are flagged.
- Autofill writes a field only if it is empty or still holds the previous lookup's value. Manual entries are kept, and "Use lookup details" replaces them on request. Make and model count as one pair.
- When the registration is changed after a lookup, the results panel and any values that lookup filled (and the user hasn't changed) are cleared. Responses for a registration that is no longer in the field are discarded.

## Configuration

These are server-side secrets only: `DVLA_VES_API_KEY`, `DVSA_API_KEY`, `DVSA_CLIENT_ID`, `DVSA_CLIENT_SECRET`, `DVSA_SCOPE` and `DVSA_TOKEN_URL` (which must be `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`). Never copy them into a browser build, tracked file, log or chat. The function logs one line per lookup: `vehicle-lookup dvla=<status> dvsa=<status> ms=<n>`. That line carries no registration, vehicle data or credentials. A missing DVLA key is logged explicitly.

## Cost and quota controls

- Both providers are called concurrently. The DVSA OAuth token is cached in the isolate until shortly before it expires, and token requests are single-flighted.
- Identical lookups that are already running share one upstream call. Successful or not-found results are reused for 60 s in memory (`checkedAt` keeps the original retrieval time). Transient failures are never reused.
- DVSA backs off after a 429 (`Retry-After`, otherwise 120 s), retries at most once on a 5xx or an expired token, and allows at most 8 concurrent registrations per isolate. On top of that come the per-IP throttle (30/min) and the staff gate.
- Vehicle history is not stored persistently until the DVSA/DVLA retention terms have been confirmed.

## Permitted use — flags for the owner

Use of both APIs depends on each provider's terms and on the purpose stated when the keys were issued. Commercial vehicle-logistics use should be confirmed against the terms issued with Axentra's keys rather than assumed. Specific points to confirm: whether caching or retention is allowed, whether it may be displayed to drivers/staff, and whether any data may be shown to customers. Customer-portal accounts are refused by the staff gate. Lookup data is not shown to customers or included in PODs.

## Release and rollback

1. Run local tests, typecheck, lint comparison and build, then the staging smoke test with an authenticated staff account.
2. A production release must be explicitly approved and must follow the repository's main-only release workflow.
3. Deploy the backward-compatible Edge Function before the frontend. The old frontend handles the new response shape: the fields are additive, and unknown error codes pass through as text.
4. Roll back via a reviewed revert of the integration commit on main, then redeploy `vehicle-lookup` through the normal production function-release workflow. No database rollback is needed. Do not remove or log the DVLA or DVSA secrets during rollback.
