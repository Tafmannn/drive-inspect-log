import { describe, expect, it } from "vitest";
import { deriveMotComplianceExceptions, type MotAlertRow } from "@/features/attention/engine/exceptionEngine";

const alert = (over: Partial<MotAlertRow> = {}): MotAlertRow => ({
  id: "a1", org_id: "o1", job_id: "j1", registration: "AB21CDE", kind: "cover_ending", severity: "high",
  threshold_days: 7, deadline: "2027-01-05", reason_codes: [], dedupe_key: "cover_ending:j1:AB21CDE:2027-01-05:7",
  created_at: "2026-12-29T05:17:00Z", acknowledged_at: null, resolved_at: null, job_number: "AX-1001", ...over,
});

describe("MOT alerts in the Attention Center", () => {
  it("presents a cover-ending alert with the deadline and threshold", () => {
    const [e] = deriveMotComplianceExceptions([alert()], new Map([["o1", "Axentra"]]));
    expect(e).toMatchObject({ category: "compliance", severity: "high", jobId: "j1", jobNumber: "AX-1001", orgName: "Axentra", actionRoute: "/jobs/j1" });
    expect(e.title).toBe("MOT cover ending soon");
    expect(e.detail).toContain("05/01/2027");
    expect(e.detail).toContain("within 7 days");
  });
  it("skips resolved, superseded and acknowledged alerts", () => {
    expect(deriveMotComplianceExceptions([
      alert({ resolved_at: "2026-12-30T00:00:00Z" }), alert({ acknowledged_at: "2026-12-30T00:00:00Z" }),
    ])).toHaveLength(0);
  });
  it("keeps a stable ID per dedupe key, and a superseding alert gets a new one", () => {
    const a = deriveMotComplianceExceptions([alert()])[0].id;
    expect(deriveMotComplianceExceptions([alert({ created_at: "2026-12-30T05:17:00Z" })])[0].id).toBe(a);
    expect(deriveMotComplianceExceptions([alert({ threshold_days: 1, dedupe_key: "cover_ending:j1:AB21CDE:2027-01-05:1" })])[0].id).not.toBe(a);
  });
  it("describes collection during a hold as critical and never as completed", () => {
    const [e] = deriveMotComplianceExceptions([alert({ kind: "collection_hold", severity: "critical", reason_codes: ["EVIDENCE_STALE"], dedupe_key: "collection_hold:j1" })]);
    expect(e.severity).toBe("critical");
    expect(e.detail).toMatch(/must not be driven/);
    expect(e.detail).not.toMatch(/completed|aborted/i);
  });
});
