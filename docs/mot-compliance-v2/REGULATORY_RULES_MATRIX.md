# MOT Compliance V2 — regulatory rules matrix

Rule version: **`mot-v2.2026-12-19`** (exported as `MOT_RULE_VERSION` from
`supabase/functions/_shared/motComplianceEngine.ts`). Every evidence row, decision and manual
resolution stores this value.

Sources were fetched directly on **19 Dec 2026** from the official hosts. Nothing below is taken from
memory. Where the sources do not settle a case, the engine returns `review_required`. It never guesses.

## Sources (verified 2026-12-19)

| ID | Source | What it establishes |
|----|--------|---------------------|
| S1 | Road Traffic Act 1988 s47, https://www.legislation.gov.uk/ukpga/1988/52/section/47 (E+W+S) | (2)(a) a test is required once the vehicle was "first registered … not less than three years before that time". (2)(b) a vehicle used on roads abroad before registration needs a test once its date of manufacture is "not less than three years before that time". (3) the period is **one year** for passenger vehicles with more than 8 passenger seats, licensed taxis and ambulances. (4) use before retail sale is disregarded. (8) "date of manufacture" means **the last day of the year** in which final assembly was completed. |
| S2 | GOV.UK *Getting an MOT*, https://www.gov.uk/getting-an-mot (content API `/api/content/getting-an-mot`) | "You must get an MOT … by the third anniversary of its registration". Fees table: ambulances, taxis and private passenger vehicles with 9+ seats are first tested at 1 year; cars, PHVs up to 8 seats, goods vehicles up to 3,500 kg and motorcycles at 3 years. "You cannot drive … if the MOT has run out", with the only exceptions being journeys to repairs or a pre-arranged test. A failed vehicle can be driven away only if "your current MOT is still valid" and "no 'dangerous' problems were listed". Lorries, buses and trailers take an annual test instead. Exempt: electric goods vehicles registered before 1 Mar 2015, tractors, some historic vehicles (V112). Example: "runs out on 15 May … earliest … 16 April", so the expiry date is the last day of cover. |
| S3 | GOV.UK *Trade licence plates*, https://www.gov.uk/trade-licence-plates | Vehicles on trade plates must "have a valid MOT, or are exempt from needing an MOT". Trade plate use does **not** remove the MOT requirement. Plates may only be used for the stated licensed purposes. |
| S4 | GOV.UK *Historic vehicles*, https://www.gov.uk/historic-vehicles | No MOT needed if built or first registered more than 40 years ago **and** with no substantial changes. This depends on facts the APIs do not provide. |
| S5 | nidirect *How the MOT scheme works*, https://www.nidirect.gov.uk/articles/how-mot-scheme-works | NI: cars and motorcycles from **four** years old; light goods vehicles from three years old; HGVs over 3,500 kg, trailers and large PCVs from one year old; buses and taxis from first use. LGV first test is "before the end of the month, three years after the date of first registration". Temporary Exemption Certificates (TECs) exist for private cars and extend MOT validity. |
| S6 | DVSA MOT History API v1.10 OpenAPI, https://documentation.history.mot.api.gov.uk/mot-history-api/api-specification/mot_history_open_api_specification.yml | The registration endpoint returns **oneOf** `VehicleWithMotResponse` ("vehicles with at least one MOT or annual test", where `motTests` is **required**) or `NewRegVehicleResponse` ("newly registered vehicles", which has **no `motTests`** and has `motTestDueDate`: "**Date the first MOT test is due**", plus `registrationDate`: "Date the vehicle was first registered"). Tests carry `dataSource` DVSA, `DVA NI` or `CVS` (commercial annual test). `testResult` is PASSED or FAILED. Defect `type` is ADVISORY, DANGEROUS, FAIL, MAJOR, MINOR, NON SPECIFIC, SYSTEM GENERATED or USER ENTERED, with a `dangerous` boolean. Errors: MOTH-NF-01 not found (404), MOTH-RL-01/02 rate limits, MOTH-FB-02 expired token. `registrationDate`/`firstUsedDate` are "in Great Britain, Northern Ireland or abroad". |
| S7 | DVLA VES v1.2.1 OpenAPI, https://developer-portal.driver-vehicle-licensing.api.gov.uk/apis/vehicle-enquiry-service/v1.2.1-vehicle-enquiry-service.json | Fields include `motStatus` (enum: No details held by DVLA, No results returned, Valid, Not valid), `motExpiryDate`, `monthOfFirstRegistration`, `monthOfFirstDvlaRegistration`, `typeApproval`, `revenueWeight`, `yearOfManufacture`, `markedForExport`. **There is no `markedAsScrapped` field in v1.2.1**; the app's existing scrapped check can only fire if DVLA adds it. |

## Matrix

| # | Jurisdiction | Category | First test | Subsequent | Required evidence for automatic decision | Source | Engine handling |
|---|---|---|---|---|---|---|---|
| R1 | GB (E/W/S) | Car/LGV ≤3,500 kg/motorcycle (MOT classes 1, 2, 4, 7) | 3rd anniversary of first registration (s47(2)(a)) | Annually (certificate expiry) | DVSA `NewRegVehicleResponse` for the same registration with a valid `motTestDueDate` **and** `registrationDate` | S1, S2, S6 | `exempt` / `allowed` while today ≤ the day before the earlier of DVSA's `motTestDueDate` and `registrationDate + 3y`. Approved wording: **"Exempt — MOT not yet required"**. |
| R2 | GB | Used abroad before UK registration (import) | Last day of the manufacture year + 3 years (s47(2)(b), (8)) | Annually | DVSA new-reg record plus evidence that the vehicle was not used abroad, or a manufacture date/year | S1, S6, S7 | The manufacture clock is applied as an additional limit (`31 Dec of manufacture year + 3y`). If DVLA `monthOfFirstRegistration` ≠ `monthOfFirstDvlaRegistration` (first registered outside DVLA's register), the result is `IMPORT_SUSPECTED`: allowed only if the manufacture clock has not run out, otherwise `review_required`. If there is no manufacture year or date, the result is `review_required`. |
| R3 | GB | Taxi licensed to ply for hire, ambulance, 9+ passenger seats | 1st anniversary (s47(3)) | Annually | Operator classification (APIs do not supply licensing status) | S1, S2 | When the job's MOT use category is `one_year` or `unknown`, a new-reg exemption **cannot** be auto-approved: `CATEGORY_REQUIRES_REVIEW`, so `review_required`. |
| R4 | GB | HGV >3,500 kg, buses, trailers (annual test, CVS) | Annual test regime (not MOT) | Annually | Outside MOT scope | S2, S6 | `heavy_annual_test` category or DVLA `typeApproval` N2/N3/M2/M3 or `revenueWeight` > 3,500 gives `CATEGORY_REQUIRES_REVIEW`, so `review_required`. A CVS test with a valid expiry is still treated as certificate evidence. |
| R5 | NI | Car/motorcycle | 4 years (S5) | Annually | DVSA does not state the jurisdiction | S5, S6 | DVSA's first-due date and the GB 3-year limit are used. This is **more restrictive** than NI law, so a lawful NI movement between years 3 and 4 needs admin resolution with evidence. It is never more lenient. Documented limitation. |
| R6 | NI | LGV | End of the month, 3 years after first registration | Annually | as R5 | S5 | GB 3-year limit (earlier or equal), so conservative. |
| R7 | NI | Private car with TEC | Extends existing certificate | — | TEC record (not in the APIs) | S5 | Not auto-recognised. An admin may resolve with TEC evidence (evidence type `temporary_exemption_certificate`, with a mandatory end date). |
| R8 | Any | Historic (40y+, no substantial change) | Exempt | — | Substantial-change facts are not available | S4 | Never automatic. Admin resolution only, with evidence type `historic_vehicle_declaration`. |
| R9 | Any | Electric goods vehicle registered before 1 Mar 2015, tractors, V112 list | Exempt | — | V112 facts are not available | S2 | Never automatic. Admin resolution only (`v112_exemption`). |
| R10 | GB | Any with a test record | — | Certificate valid **to the end of** `expiryDate` | DVSA latest PASSED test expiry; latest test not FAILED with dangerous defects | S2, S6 | `valid`: cover runs to the expiry day inclusive; from the next day the result is `expired`/`blocked`. |
| R11 | GB | Failed test, certificate still valid, no dangerous defect | — | — | DVSA tests | S2 | Lawful to drive away, but the brief requires review, so `FAILED_LATEST_TEST` gives `review_required` (an admin may resolve with a repair or retest record). |
| R12 | GB | Failed with a dangerous defect | — | — | DVSA tests | S2 | `DANGEROUS_DEFECT` gives `blocked`. It cannot be overridden. |
| R13 | Any | Expired MOT, journey to a pre-booked test or to repairs | Statutory exception | — | Booking evidence | S2 | **Out of scope for normal movement.** There is no override path; it stays a separate, unimplemented process (brief §6.10). |

## Date boundaries

* All "today" values are the **Europe/London calendar date** derived from server time (`todayInUk`).
  Evidence ages use UTC instants, so daylight-saving changes do not move them.
* `cover_until` is the **last calendar day movement is permitted** (inclusive):
  certificate → `expiryDate`; first test → the day **before** `motTestDueDate` or the third anniversary,
  whichever is earlier. s47(2)(a) requires a test once the vehicle has been registered "not less than
  three years", which includes the anniversary itself.
* Leap day: the third anniversary of 29 Feb is taken as **28 Feb** (the earlier of the possible
  readings), so the cover ends on 27 Feb.
* Evidence reliance: `reliance_until = min(verified_at + 24h, end of cover_until in UK time)`.
  Reading cached evidence never changes `verified_at`. A failed refresh is recorded separately and
  never moves it.

## Uncertainties (documented, handled as review)

1. Whether DVSA's `motTestDueDate` reflects the 1-year class for taxis/ambulances (licensing is a local
   authority matter and is not in the API). Mitigation: the job's MOT use category (R3).
2. NI 4-year rule: handled conservatively (R5).
3. How DVSA populates the new-reg record for imports. Mitigation: R2.
4. `markedAsScrapped` is not in the VES v1.2.1 schema. The existing guard is kept in case DVLA supplies it.
5. Whether the MOT exemption ends at the start of the anniversary day (the engine assumes it does, which
   is the more restrictive reading).
