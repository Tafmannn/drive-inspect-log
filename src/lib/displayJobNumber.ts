/** Display only. Never substitute a database key for a missing job number. */
export function displayJobNumber(number?: string | null, fallback?: string | null) {
  return number?.trim() || fallback?.trim() || "Number unavailable";
}
