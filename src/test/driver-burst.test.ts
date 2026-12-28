import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { jobListRetryDelay, retryJobList } from "@/lib/jobListRecovery";

describe("200 simulated independent job lists", () => {
  it("recovers 72 interrupted reads without repeating successful requests", async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const counts = Array<number>(200).fill(0);
    try {
      const results = Promise.all(counts.map((_, i) => client.fetchQuery({
        queryKey: ["jobs", "active", "driver", i],
        queryFn: async () => {
          counts[i]++;
          if (i < 72 && counts[i] === 1) throw new TypeError("Failed to fetch");
          return [i];
        },
        retry: retryJobList,
        retryDelay: jobListRetryDelay,
      })));
      await vi.advanceTimersByTimeAsync(1199);
      expect(counts.every(n => n === 1)).toBe(true);
      await vi.advanceTimersByTimeAsync(2500);
      expect(await results).toEqual(counts.map((_, i) => [i]));
      expect(counts.filter(n => n === 2)).toHaveLength(72);
      expect(counts.filter(n => n === 1)).toHaveLength(128);
    } finally {
      client.clear();
      vi.useRealTimers();
    }
  });
});
