// Fail closed outside the known environments. Production keeps its existing
// bucket; staging requires an explicitly provisioned, separate private bucket.
export const PRODUCTION_EVIDENCE_BUCKET = "axentra_db";
export const STAGING_EVIDENCE_BUCKET = "axentra-staging-evidence-mfedxybzajdgavzmajkl";

export function resolveEvidenceBucket(projectUrl: string | undefined, configuredBucket: string | undefined): string | null {
  try {
    const url = new URL(projectUrl ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) return null;
    if (url.hostname === "lynkvfduzqdyvlzgriyh.supabase.co") return PRODUCTION_EVIDENCE_BUCKET;
    if (url.hostname === "mfedxybzajdgavzmajkl.supabase.co" &&
        configuredBucket === STAGING_EVIDENCE_BUCKET) return STAGING_EVIDENCE_BUCKET;
  } catch {
    return null;
  }
  return null;
}

export function configuredEvidenceBucket(): string | null {
  const env = (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env;
  return resolveEvidenceBucket(env?.get("SUPABASE_URL"), env?.get("GCS_BUCKET_NAME"));
}
