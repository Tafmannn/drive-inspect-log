# DVLA + DVSA vehicle lookup — staging release report (4 Dec 2026)

**Verdict: GO, by owner waiver.** The owner waived the live staging test for this release on 4 Dec 2026. Merging and the production deploy each still need the owner's explicit approval.

The code is complete, tested against mocks and deployed to staging, and CI passes on PR #202. The live provider checks and the authenticated end-to-end checks were **not run**. The staging fixture password could not be made available to the test session, so the owner waived them for this release only. They remain **BLOCKED**, not passed. The first lookup of an authorised vehicle in production (step 3 of the deployment sequence) is therefore the first live check of this code. Run `scripts/staging/regression/vehicle-lookup-smoke.mjs` once the password is available.

## Scope and environment

| Item | Value |
| --- | --- |
| Branch | `claude/dvla-dvsa-integration-lr79cg` (on top of `feature/dvsa-vehicle-intelligence` @ `a46934fb`; based on `main` @ `1632c9cb`, no conflicts) |
| Commits | `336029d0` (integration fixes), `3891dd3d` (draft save + chart), `ce516d9b` (smoke script), plus this report |
| Staging function | `vehicle-lookup` **v8** on `mfedxybzajdgavzmajkl` (axentra-staging). Deployed from the `336029d0` sources; later commits are frontend/scripts only |
| Production | Not touched (`lynkvfduzqdyvlzgriyh`). Nothing merged to `main`. No Vercel deployment |

## Root causes and fixes

1. **Model autofill failed whenever DVLA failed or the makes were spelt differently.** The form only filled values after a DVLA success, and the model needed DVLA's make and DVSA's make to match exactly. Now `src/lib/vehicleIdentity.ts` takes the make from DVLA (falling back to DVSA) and the model from DVSA on its own. Makes are compared after normalisation (aliases and diacritics). Models are matched to the catalogue, and a duplicated manufacturer prefix is stripped without breaking multi-word models such as Range Rover Evoque. If the makes conflict, a warning is shown and make/model are not filled.
2. **A missing DVLA key could not be diagnosed.** It returned `DVLA_UNAVAILABLE` and logged nothing. This is the most likely cause of the earlier "road tax unavailable" result (logs from 10:11 UTC show successful calls with no DVLA error). The new `_shared/dvlaVes.ts` returns `DVLA_NOT_CONFIGURED` / `DVLA_RATE_LIMITED`, adds `dvlaStatus`, and logs status only.
3. **Autofill overwrote manual entries and left stale values behind.** Manual entries are now kept, with an explicit "Use lookup details" button. Make and model count as one pair. Changing the registration clears values the lookup filled. Responses for a registration that is no longer in the field are discarded.
4. **401, 403 and 429 all showed a generic error.** The status was detected by searching the error message for "401", which never appears there. It is now read from `FunctionsHttpError.context`.
5. **The new-job draft saved the previous vehicle's make and model.** The lookup ran from an older render's state. It now saves through the latest callback once React has rendered.
6. **Display.** Added an identity block showing the source of each field, status badges with an icon and text (colour is never the only signal), UK dates, per-provider verification and timestamps, historical defects labelled as historical, recall shown as "unverified" when DVSA doesn't say, and a full-width mileage chart.

The response contract is backward compatible. The existing top-level fields keep their DVLA-only meaning, and `dvlaStatus` / `motHistory` are additions. `_shared/vehicleLookupCore.ts` calls both providers concurrently, shares in-flight requests and reuses stable results for 60 s. The staff gate and the per-IP throttle are unchanged.

## Results

| Check | Result |
| --- | --- |
| Baseline (integration branch before changes) | 2,278/2,278 pass. The historical "1 failure" did not reproduce, so it could not be traced |
| Full suite (final) | **2,348/2,348 pass** (70 new tests) |
| TypeScript (`npm run typecheck`) | Pass |
| Build (`npm run build`) | Pass |
| Lint on touched files | No new errors. The 1 error in `JobForm.tsx` (`no-explicit-any`) was there before |
| Deno type-check | `_shared/dvlaVes.ts`, `vehicleLookupCore.ts`, `dvsaMot.ts` pass. The entrypoint was not checked (`deno.land` blocked from the test environment) |
| Secrets in the frontend bundle or git history | None found |
| CI (PR #202, `955ca5ec`) | **Pass.** `validate`, SonarQube (quality gate passed, 93.3% coverage on new code) and `conditions` all pass. `validate` had been red on `main` because a rollback file was missing for `20261127200000_client_self_billing`; that file is added here. The live realtime probe [15] still warns, and it doesn't block |

## Requirement status

| Requirement | Status | Evidence |
| --- | --- | --- |
| Unauthenticated callers refused | VERIFIED PASS (live, v7 and v8) | HTTP 401 with no token, the publishable key, or a forged JWT |
| Live DVLA fields for YD66 OWP | BLOCKED | No staff session |
| Live DVSA history / model for YD66 OWP | BLOCKED | No staff session |
| Staff allowed / client and suspended refused (live) | BLOCKED | No fixture password. The gate rules are unit-tested (`staff-gate.test.ts`) |
| DVLA scenarios: taxed, untaxed, SORN, not found, missing or invalid key, 429, 5xx, timeout, malformed | VERIFIED PASS (mocked) | `dvla-ves.test.ts` |
| DVSA OAuth, token caching, expiry and renewal, 429 back-off, concurrency | VERIFIED PASS (mocked) | `dvsa-mot.test.ts` |
| One provider fails, the other still works; both fail; concurrency and dedupe | VERIFIED PASS (mocked) | `vehicle-lookup-core.test.ts` |
| Model autofill, normalisation, conflicts, manual overrides, stale clearing | VERIFIED PASS (mocked) | `vehicle-identity.test.ts`, `job-form-vehicle-lookup.test.tsx` |
| Responsive layout at 320/375/390/430/768/1440 px | VERIFIED PASS (mocked data, real UI) | Playwright: 0 px overflow, no page errors, autofill and stale clearing confirmed at each width |
| End-to-end job creation on staging | BLOCKED | No staff session |
| Collection and delivery workflows | NOT TESTED live. Their unit tests pass | `InspectionFlow` uses the same updated card |
| Customer portal and POD | NOT APPLICABLE | They do not use the vehicle lookup |
| Permitted-use review (DVLA/DVSA terms) | BLOCKED | Documentation hosts unreachable from the test environment. The owner must confirm commercial use, caching and display terms |
| Lookup timings | BLOCKED | The smoke script records them |

## Before GO (items 1–2 waived by the owner for this release; 4 done)

1. Add `STAGING_FIXTURE_PASSWORD` (letters and digits only) to the `drive-inspect-log` cloud environment, start a new session, and run `node scripts/staging/regression/vehicle-lookup-smoke.mjs`. It needs to pass, with DVLA `available`, DVSA `available` and a model present.
2. Run the end-to-end Create Job flow on staging and check the saved job's identity.
3. Confirm the DVLA VES and DVSA MOT History terms for Axentra's use.
4. ~~Open a PR to `main` and get CI green.~~ Done: PR #202 passes CI.

**Security note:** a fixture password was shown in a screenshot in the working session on 4 Dec. It must be replaced (SQL update on the `zz-*@axentra-staging.test` accounts) and never reused.

**Update 19 Dec 2026: password replaced.** All 9 `zz-*@axentra-staging.test` accounts on staging (`mfedxybzajdgavzmajkl`) now use a new random 20-character password (letters and digits only). The bcrypt hash was generated locally, so only the hash reached the database. The SQL update ran behind the staging marker guard. All 90 existing sessions and refresh tokens for these accounts were revoked. Sign-in was checked for `zz-a-driver`, `zz-a-admin` and `zz-superadmin`, and a wrong password is still refused. The new password is held by the owner, not in Git. Production was not touched. The live checks above stay **BLOCKED** until `STAGING_FIXTURE_PASSWORD` is set to the new value and the smoke test passes.

## Production deployment sequence (requires separate owner approval)

1. Merge the reviewed PR to `main`.
2. Deploy `vehicle-lookup` to production through the release workflow, **before** the frontend. It is backward compatible.
3. Release the frontend via `main`, then check one authorised vehicle in production.

**Rollback:** revert the merge on `main`, then redeploy the previous `vehicle-lookup`. No database change is involved, and the secrets stay in place.

## Remaining risks

- The live response shapes are unverified against this code version. The parsers follow the documented formats and reject mismatched or malformed records.
- The 60 s reuse and the DVSA token cache are per isolate. A cold start costs one extra token request.
- Usage terms are unconfirmed. Do not show lookup data to customers until they are confirmed.
