# Vehicle badge coverage

Audited December 2026.

## Collection

111 manufacturers are registered: the 71 already in production and 40 added.

| Group | Makes | Production | Staging |
|---|---:|---|---|
| Original | 21 | Badge | Badge |
| First expansion | 50 | Badge | Badge |
| Second expansion, artwork built | 39 | Neutral icon until rights are cleared | Badge |
| Second expansion, no artwork | 1 | Neutral icon | Neutral icon |

Vanden Plas has no artwork because no traceable source was found. Mitsubishi Fuso was built from a screenshot of the Commons logo supplied by the owner, because the original download was rate limited.

## Axentra records

Read-only query of `jobs.vehicle_make` in production, which is the only column holding a make.

- 115 jobs, 71 of them flagged as tests. 111 have a make and 4 are blank.
- 35 distinct spellings. Every one resolves to one of the original 71 badges.
- Coverage is 100% of non-blank values and of non-blank records, and 96.5% of all records. It is the same before and after this expansion.
- No return or exchange job types are recorded yet, so they could not be measured.

None of the 40 added makes has appeared on a job. The case for them is the UK vehicle parc below, not current demand.

## UK licensed vehicles

DfT table [VEH0120](https://assets.publishing.service.gov.uk/media/6aad4b12086ce7c57b8186f3/df_VEH0120_UK.csv), 2026 Q2, licensed only, motorcycles excluded. Share of vehicles whose DVLA make resolves to artwork:

| Body type | Vehicles | 71 badges | With all built artwork |
|---|---:|---:|---:|
| Cars | 34,888,140 | 99.2% | 99.6% |
| Light goods | 4,958,081 | 97.5% | 98.6% |
| Heavy goods | 539,513 | 46.9% | 90.9% |
| Buses and coaches | 143,580 | 68.1% | 72.4% |
| Other | 881,875 | 11.9% | 13.5% |
| All | 41,411,189 | 96.3% | 97.4% |

The last column applies on staging. The heavy goods gain comes mainly from DAF, Scania, Renault Trucks and the DVLA spelling "ISUZU TRUCKS".

These makes have no row of their own in the table: GMC, RAM, Lucid, Rivian, NIO, Zeekr, Hongqi, BAIC, Aiways, Pagani and Rimac. DVLA files many GMCs under "CHEVROLET GMC", which stays on the neutral icon because the two cannot be told apart.

## Refreshing the artwork

`scripts/badge-pipeline/badges.json` is the register: source, checksum, original size, recipe, output and rights for each added make. `build_badges.py` rebuilds every file from it, and `--check` confirms the committed files match. The review gallery is at `/dev/vehicle-badges` on staging and in local development. It is not in production builds.
