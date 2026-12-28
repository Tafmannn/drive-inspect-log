import { describe, expect, it } from "vitest";
import { jobListPollMs, jobListRetryDelay, retryJobList } from "@/lib/jobListRecovery";

describe("active job reads", () => {
  it.each([408, 429, 500, 502, 503, 504, 520])("bounds retries for HTTP %i", status => {
    expect([0, 1, 2].map(n => retryJobList(n, { status }))).toEqual([true, true, false]);
  });
  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "connection reset"])("recovers from %s", message => {
    expect(retryJobList(0, { status: 0, code: "", message })).toBe(true);
  });
  it.each([{ status: 401 }, { status: 403 }, { status: 400 }, { code: "42501" }, { name: "AbortError" }, { message: "AbortError: request aborted" }, new Error("unknown")])("stops on non-transient errors", error => {
    expect(retryJobList(0, error)).toBe(false);
  });
  it("spreads retries and never extends the polling interval beyond a minute", () => {
    expect(jobListRetryDelay(0)).toBeGreaterThanOrEqual(1200);
    expect(jobListRetryDelay(0)).toBeLessThan(3600);
    expect(jobListRetryDelay(1)).toBeGreaterThanOrEqual(4500);
    expect(jobListRetryDelay(1)).toBeLessThan(8500);
    expect(jobListPollMs).toBeLessThanOrEqual(60000);
  });
});
