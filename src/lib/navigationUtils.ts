/**
 * Context-aware back navigation.
 *
 * Pages reachable from multiple entry points (driver app, control centre, admin)
 * accept a `?from=` search param. This helper reads it and returns the correct
 * back-navigation target, falling back to a sensible default.
 */

const ALLOWED_BACK_PREFIXES = ["/control", "/admin", "/super-admin", "/jobs", "/expenses", "/invoice"];

export function resolveBackTarget(
  searchParams: URLSearchParams,
  fallback: string,
): string {
  const from = searchParams.get("from");
  if (from && ALLOWED_BACK_PREFIXES.some((p) => from.startsWith(p))) {
    return from;
  }
  return fallback;
}

/** Router state on a link whose own page is one step back in the history. */
export interface BackState { backTo?: string }

/** True when `target` is the page just left, so Back can return to it as it was, scroll position included. */
export function cameFrom(state: unknown, target: string): boolean {
  return !!target && (state as BackState | null)?.backTo === target;
}

/**
 * A page opened from a record that was itself opened from Driver Pay (or from another record).
 * Back goes one step at a time: POD to job, job to the pay section. Elsewhere the first page is
 * carried along, as `withFrom` does.
 */
export function childLink(path: string, searchParams: URLSearchParams, here: string): { to: string; state?: BackState } {
  const from = searchParams.get("from") ?? "";
  if (!["/control/driver-pay", "/jobs/"].some((p) => from.startsWith(p))) return { to: withFrom(path, searchParams) };
  return { to: `${path}${path.includes("?") ? "&" : "?"}from=${encodeURIComponent(here)}`, state: { backTo: here } };
}

/**
 * Propagates the `from` context when navigating deeper
 * (e.g. Job Detail → POD, Job Detail → Edit).
 */
export function withFrom(
  path: string,
  searchParams: URLSearchParams,
): string {
  const from = searchParams.get("from");
  if (!from) return path;
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}from=${encodeURIComponent(from)}`;
}
