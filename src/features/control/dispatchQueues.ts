import { ukToday } from "@/lib/collectionDate";
import { JOB_STATUS as S } from "@/lib/statusConfig";

export const READY = [S.READY_FOR_PICKUP, S.ASSIGNED];
export const MOVING = [S.PICKUP_IN_PROGRESS, S.PICKUP_COMPLETE, S.IN_TRANSIT, S.DELIVERY_IN_PROGRESS];

// Midnight in London is 23:00 UTC on the preceding day during BST.
// Test the actual boundary, not the offset at noon on a clock-change day.
export function ukWindow(now = new Date()) {
  const start = (day: string) => {
    const utc = Date.parse(day + "T00:00:00Z");
    const earlier = new Date(utc - 3600000);
    return ukToday(earlier) === day ? earlier.toISOString() : new Date(utc).toISOString();
  };
  const day = ukToday(now);
  return [start(day), start(new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10))];
}

// Queries must order by a unique key (or use id as their last tie breaker).
// Reject partial or overlapping reads so React Query can retry the entire load.
export async function readPages<T extends { id: string }>(
  load: (first: number, last: number) => PromiseLike<{ data: T[] | null; error: unknown; count: number | null }>,
): Promise<T[]> {
  const rows = new Map<string, T>();
  let total: number | undefined;
  do {
    const { data, error, count } = await load(rows.size, rows.size + 199);
    if (error) throw error;
    if (!data || count == null || (total !== undefined && count !== total) || (!data.length && count)) {
      throw new Error("Incomplete job list. Refresh to try again.");
    }
    total = count;
    for (const row of data) {
      if (rows.has(row.id)) throw new Error("Job order changed during refresh.");
      rows.set(row.id, row);
    }
    if (rows.size > total) throw new Error("Job count changed during refresh.");
  } while (rows.size < total);
  return Array.from(rows.values());
}

export const isDispatchQueue = (status?: string) =>
  !!status && ["ready", "moving", "today", "unassigned", "stale", "active"].includes(status);
