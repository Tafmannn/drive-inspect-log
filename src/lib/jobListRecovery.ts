// React Query owns retries. Only use these options for idempotent list reads.
export function retryJobList(failures: number, error: unknown): boolean {
  if (failures >= 2 || !error || typeof error !== "object") return false;
  const { status, code, name, message } = error as {
    status?: number; code?: string; name?: string; message?: string;
  };
  if (name === "AbortError" || /abort|cancel/i.test(message ?? "")) return false;
  if (status) return [408, 429, 500, 502, 503, 504, 520].includes(status);
  if (code && !["ECONNRESET", "ETIMEDOUT", "PGRST003"].includes(code)) return false;
  return !!code || name === "TimeoutError" ||
    /failed to fetch|fetch failed|load failed|network ?error|network request failed|connection reset|timed? ?out/i.test(message ?? "");
}

export function jobListRetryDelay(attempt: number): number {
  // Spread recovery across devices, even if all drivers lose connectivity together.
  return (attempt === 0 ? 1200 : 4500) + Math.floor(Math.random() * (attempt === 0 ? 2400 : 4000));
}

// Keep the one-minute maximum refresh interval without synchronising every phone.
export const jobListPollMs = 55_000 + Math.floor(Math.random() * 5001);
