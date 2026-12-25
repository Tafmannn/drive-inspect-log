import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/hooks/useClientNames", () => ({ useClientNames: (needed: boolean) => (needed ? new Map([["c1", "Reed Leasing"]]) : undefined) }));
import { ComplianceDigest } from "@/features/attention/components/ComplianceDigest";
import { groupComplianceDigest } from "@/features/attention/lib/complianceDigest";
import { deriveComplianceExceptions, deriveMotComplianceExceptions, type MotAlertRow } from "@/features/attention/engine/exceptionEngine";

const doc = (id: string, related_type: string, related_id: string) => ({ id, org_id: "o1", related_type, related_id, document_type: "Insurance", expires_at: "2020-01-01" });
const mot = (id: string, kind: MotAlertRow["kind"]) => ({ id, org_id: "o1", job_id: "j1", registration: "AB12 CDE", kind, severity: "high", threshold_days: null, deadline: null, reason_codes: [], dedupe_key: id, created_at: "2026-01-01", acknowledged_at: null, resolved_at: null }) as MotAlertRow;
const alerts = [
  ...deriveComplianceExceptions(
    [doc("d1", "client", "c1"), doc("d2", "organisation", "o1"), doc("d3", "driver", "p1"), doc("d4", "driver", "p2")] as Parameters<typeof deriveComplianceExceptions>[0],
    [{ user_id: "u1", full_name: "Sam Driver", org_id: "o1", licence_expiry: null, right_to_work: "yes", bank_captured: true, is_active: true, archived_at: null }] as Parameters<typeof deriveComplianceExceptions>[1],
    new Map([["p1", "Sam Driver"], ["p2", "Pat Driver"]]), new Map(), new Map([["p1", "u1"]]),
  ),
  ...deriveMotComplianceExceptions([mot("m1", "collection_hold"), mot("m2", "cover_ending")]),
];

describe("compliance alerts by who they are about", () => {
  it("files every alert the app raises under its driver, client, organisation or job", () => {
    const by = (type: string) => groupComplianceDigest(alerts, new Map([["c1", "Reed Leasing"]])).filter((g) => g.entityType === type);
    expect(by("other")).toEqual([]);
    expect(by("client")).toMatchObject([{ entityName: "Reed Leasing", route: "/control/clients/c1", expiredCount: 1 }]);
    expect(by("organisation")).toHaveLength(1);
    expect(by("driver").map((g) => g.entityName).sort()).toEqual(["Pat Driver", "Sam Driver"]);
    expect(by("driver").find((g) => g.entityName === "Sam Driver")).toMatchObject({ expiredCount: 1, missingCount: 1 });
    expect(by("job")).toMatchObject([{ entityName: "AB12 CDE", route: "/jobs/j1", expiringCount: 1, checkCount: 1, missingCount: 0 }]);
  });

  it("shows names, and doesn't claim all clear when some checks didn't load", () => {
    const { unmount } = render(<MemoryRouter><ComplianceDigest exceptions={alerts} /></MemoryRouter>);
    expect(screen.getByText("Reed Leasing")).toBeInTheDocument();
    expect(screen.getByText("1 to check")).toBeInTheDocument();
    unmount();
    render(<MemoryRouter><ComplianceDigest exceptions={[]} unread /></MemoryRouter>);
    expect(screen.queryByText(/All entities are compliant/)).toBeNull();
  });
});
