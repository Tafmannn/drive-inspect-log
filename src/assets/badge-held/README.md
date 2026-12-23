# Held badges

Artwork whose usage rights are not cleared. It is built and shown on staging only. Production, and any build without `VITE_APP_ENV=staging` and `VITE_VEHICLE_BADGES_ENABLED=true`, contains none of these files and shows the neutral car icon.

Sources, checksums, recipes and rights status: `scripts/badge-pipeline/badges.json`.

## Releasing a badge

1. Record the permission in its `rights` field in `badges.json` and set `releaseEligible` to `true`.
2. Move the WebP to `src/assets/badge-extension/` and update `file`.
3. Run `npm test`. The tests fail if a file is in a folder its status does not allow.

No resolver change is needed. Production release still needs the owner's approval.
