import { expect, it, vi } from "vitest";
import { groupJobsByQueue } from "@/features/jobs/selectors";
import { listAcknowledgedEvidenceJobIds } from "@/lib/evidenceAckApi";
import { windowErrorSeverity } from "@/lib/logger";

const range = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({
    select() { return this; },
    like() { return this; },
    order() { return this; },
    range,
  }) },
}));

it("keeps recent missing inspections in scope only for completed and review jobs", () => {
  const recent = new Date().toISOString();
  const jobs = ["completed", "pod_ready", "delivery_complete", "archived", "failed", "cancelled", "aborted"]
    .map(status => ({ status, updated_at: recent }));
  jobs.push({ status: "completed", updated_at: new Date(Date.now() - 7 * 86400_000).toISOString() });
  expect(groupJobsByQueue(jobs).missingEvidence).toEqual(jobs.slice(0, 3));
});

it("reads later dismissals and ignores expired and mismatched entries", async () => {
  const rows = Array.from({ length: 202 }, (_, i) => ({
    id: String(i), job_id: String(i), exception_id: "evidence:" + i, snoozed_until: null as string | null,
  }));
  rows[0].snoozed_until = "2001-01-01T00:00:00Z";
  rows[200].exception_id = "evidence:other";
  range.mockImplementation((start: number, end: number) => ({
    data: rows.slice(start, end + 1), count: rows.length, error: null,
  }));
  const ids = await listAcknowledgedEvidenceJobIds();
  expect(ids.size).toBe(200);
  expect(ids.has("201")).toBe(true);
  expect(ids.has("200")).toBe(false);
  expect(ids.has("0")).toBe(false);
});

it("rejects a partial dismissal list", async () => {
  range.mockResolvedValueOnce({ data: [], count: 10, error: null });
  await expect(listAcknowledgedEvidenceJobIds()).rejects.toThrow("Incomplete");
});

it.each(["ResizeObserver loop completed with undelivered notifications.", "ResizeObserver loop limit exceeded"])(
  "distinguishes browser notices from exceptions for %s", message => {
    expect(windowErrorSeverity({ message, error: null })).toBe("info");
    expect(windowErrorSeverity({ message, error: new Error(message) })).toBe("error");
    expect(windowErrorSeverity({ message: "Uncaught " + message, error: null })).toBe("error");
  },
);
