import { z } from "zod";

const count = z.number().int().nonnegative();
export const healthSchema = z.object({
  observed: z.iso.datetime({ offset: true }),
  connections: count, capacity: count.positive(), missing: count,
  reports: count, pending: count.nullable(), failedUploads: count.nullable(),
  waiting: count.nullable(), failedSyncs: count.nullable(),
  errors: count, readErrors: count,
  finance: z.object({ repeatPayments: count, unbalanced: count, highFinance: count }).nullable(),
});

export type Snapshot = z.infer<typeof healthSchema> & { latency: number };
export type Reading = "latency" | "connections" | "readErrors" | "errors" | "pending" | "failedUploads"
  | "waiting" | "failedSyncs" | "missing" | "unbalanced" | "repeatPayments" | "highFinance";
export type Indicator = { id: Reading; label: string; value: string; detail: string; level: "normal" | "review" | "critical" | "unknown" };

function level(value: number, warn: number, critical: number): Indicator["level"] {
  if (value >= critical) return "critical";
  return value >= warn ? "review" : "normal";
}

export function indicators(s: Snapshot): Indicator[] {
  const ratio = s.connections / s.capacity;
  const items: Indicator[] = [
    { id: "latency", label: "Response time", value: s.latency + " ms", detail: "This health check", level: level(s.latency, 1500, 5000) },
    { id: "connections", label: "Database connections", value: s.connections + " / " + s.capacity, detail: "Whole server, including idle", level: level(ratio, 0.75, 0.9) },
  ];
  function metric(id: Reading, label: string, value: number | null | undefined, detail: string, critical = Infinity) {
    items.push({ id, label, value: value == null ? "—" : String(value), detail, level: value == null ? "unknown" : level(value, 1, critical) });
  }
  metric("readErrors", "Failed job reads", s.readErrors, "Reported attempts · 1 hour", 10);
  metric("errors", "App errors", s.errors, "Logged errors · 1 hour", 10);
  metric("pending", "Pending uploads", s.pending, "Waiting or uploading");
  metric("failedUploads", "Upload failures", s.failedUploads, "Failed or blocked", 1);
  metric("waiting", "Waiting to sync", s.waiting, "Inspection submissions");
  metric("failedSyncs", "Failed syncs", s.failedSyncs, "Inspection submissions", 1);
  metric("missing", "Missing evidence", s.missing, "Finished jobs · 30 days", 1);
  metric("unbalanced", "Payment discrepancies", s.finance?.unbalanced, "Allocations and credits · 30 days", 1);
  metric("repeatPayments", "Repeat payments", s.finance?.repeatPayments, "Same driver and day · 30 days");
  metric("highFinance", "Finance alerts", s.finance?.highFinance, "High priority · 30 days", 1);
  return items;
}
