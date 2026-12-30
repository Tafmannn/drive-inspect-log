import { expect, it } from "vitest";
import { rollup, overallStatus } from "../../release-validation/lib/types.mjs";

it("keeps an unrun check visible beside passing checks", () => {
  expect(rollup(["PASS", "NOT_EXECUTED"])).toBe("WARNING");
  expect(rollup(["NOT_EXECUTED", "PASS", "FAIL"])).toBe("FAIL");
  expect(rollup([])).toBe("NOT_EXECUTED");
});

it("never marks an empty or incomplete release as passed", () => {
  const pass = { status: "PASS", critical: true };
  const missing = { status: "NOT_EXECUTED", critical: true };
  const filtered = { status: "SKIPPED", critical: false };
  expect(overallStatus([])).toBe("NOT_EXECUTED");
  expect(overallStatus([filtered])).toBe("SKIPPED");
  expect(overallStatus([pass, filtered])).toBe("PASS");
  expect(overallStatus([missing, filtered])).toBe("NOT_EXECUTED");
  expect(overallStatus([pass, missing])).toBe("WARNING");
});

it("preserves blocking failures and surfaces non-critical failures", () => {
  const failure = { status: "FAIL", critical: false };
  expect(overallStatus([failure])).toBe("WARNING");
  expect(overallStatus([failure, { ...failure, critical: true }])).toBe("FAIL");
});

it("requires every isolation result exactly once and preserves a missing fixture", async () => {
  const { parseIsolationChecks } = await import("../../release-validation/suites/13-org-isolation.mjs");
  const results = [
    "BEGIN", "driver_rls_context|PASS|context", "driver_sees_only_own_org|PASS|jobs",
    "driver_no_cross_org_receipts|PASS|receipts", "ROLLBACK",
  ].join("\n");
  const statuses = (text: string) => parseIsolationChecks(text).map(row => row.status);
  expect(statuses(results)).toEqual(["PASS", "PASS", "PASS"]);
  expect(statuses(results.split("driver_no_cross_org_receipts")[0])).toEqual(["PASS", "PASS", "NOT_EXECUTED"]);
  expect(statuses(results.replace("PASS|receipts", "NOT_EXECUTED|missing"))).toEqual(["PASS", "PASS", "NOT_EXECUTED"]);
  expect(statuses(results + "\ndriver_rls_context|PASS|again")[0]).toBe("FAIL");
  expect(statuses(results.replace("PASS|jobs", "FAIL|wrong organisation"))[1]).toBe("FAIL");
});

it("accepts only a completed live acknowledgement test from the runner", async () => {
  const { verifiedAckResult } = await import("../../release-validation/suites/15-realtime-smoke.mjs");
  const title = "updates the live admin count on dismissal and undo without a reload";
  const report = (status: string, name = title) => JSON.stringify({
    success: true, testResults: [{ assertionResults: [{ status, title: name }] }],
  });
  expect(verifiedAckResult(report("passed"))).toBe(true);
  expect(verifiedAckResult(report("skipped"))).toBe(false);
  expect(verifiedAckResult(report("passed", "unrelated"))).toBe(false);
  expect(verifiedAckResult("")).toBe(false);
});
