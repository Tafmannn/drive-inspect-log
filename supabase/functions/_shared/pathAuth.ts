// Pure, dependency-free storage path-authorization logic.
//
// Kept free of Deno/Supabase imports so it can be unit-tested under vitest
// (see src/test/storage-path-auth.test.ts) and reused by _shared/auth.ts.
//
// All GCS/signature object paths are of the form `jobs/<jobId>/...`, so the
// owning job (and hence org) is derivable from the path. Anything that does not
// embed a valid job UUID is rejected (fail closed).

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Characters no stored evidence path uses and that URL parsing rewrites, strips
// or treats as a delimiter: controls, backslash, `%`, `?` and `#`.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS_RE = /[\u0000-\u001f\u007f\\%?#]/;

/**
 * True when the path is canonical: no empty, `.` or `..` segments and no
 * characters that URL parsing changes. Everything else is refused.
 */
export function isCanonicalObjectPath(objectPath: string): boolean {
  if (UNSAFE_CHARS_RE.test(objectPath)) return false;
  return objectPath.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/**
 * Extract the job UUID from a storage object path of the form
 * `jobs/<jobId>/...` (one leading slash is tolerated). Returns null when the
 * path does not start with a valid job segment or is not canonical.
 */
export function extractJobIdFromPath(objectPath: string): string | null {
  if (!objectPath || typeof objectPath !== "string") return null;
  const path = objectPath.replace(/^\//, "");
  if (!isCanonicalObjectPath(path)) return null;
  const [root, jobId, ...rest] = path.split("/");
  if (root !== "jobs" || rest.length === 0 || !UUID_RE.test(jobId)) return null;
  return jobId;
}
