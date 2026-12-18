import { describe, expect, it } from "vitest";
import { resolveEvidenceBucket, PRODUCTION_EVIDENCE_BUCKET, STAGING_EVIDENCE_BUCKET } from "../../supabase/functions/_shared/evidenceBucket";

const production = "https://lynkvfduzqdyvlzgriyh.supabase.co";
const staging = "https://mfedxybzajdgavzmajkl.supabase.co";

describe("environment-isolated evidence buckets", () => {
  it("preserves production bucket regardless of staging setting", () => {
    expect(resolveEvidenceBucket(production, undefined)).toBe(PRODUCTION_EVIDENCE_BUCKET);
    expect(resolveEvidenceBucket(production + "/", STAGING_EVIDENCE_BUCKET)).toBe(PRODUCTION_EVIDENCE_BUCKET);
  });
  it("requires explicit staging-only bucket and refuses production bucket", () => {
    expect(resolveEvidenceBucket(staging, STAGING_EVIDENCE_BUCKET)).toBe(STAGING_EVIDENCE_BUCKET);
    expect(resolveEvidenceBucket(staging, undefined)).toBeNull();
    expect(resolveEvidenceBucket(staging, PRODUCTION_EVIDENCE_BUCKET)).toBeNull();
    expect(resolveEvidenceBucket(staging, "another-bucket")).toBeNull();
  });
  it.each([undefined, "", "http://mfedxybzajdgavzmajkl.supabase.co", staging + ".example.com",
    staging + "/rest/v1", staging + "?target=production", "https://unknown.supabase.co",
    "https://user:pass@mfedxybzajdgavzmajkl.supabase.co", staging + ":8080"])(
    "rejects an unknown or malformed endpoint: %s", (url) => {
      expect(resolveEvidenceBucket(url, STAGING_EVIDENCE_BUCKET)).toBeNull();
    },
  );
});
