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
