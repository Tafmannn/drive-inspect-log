import { describe, expect, it } from "vitest";
import { jobDateIssue } from "./jobDateIssue";

describe("Driver Pay job dates", () => {
  it("accepts same-day and 366 elapsed days including leap dates", () => {
    expect(jobDateIssue("2024-02-29", "2024-02-29")).toBeNull();
    expect(jobDateIssue("2024-01-01", "2025-01-01")).toBeNull();
  });
  it.each([
    ["", "2026-01-01"], ["2026-01-01", ""], ["2026-02-29", "2026-03-01"],
    ["2026-01-02", "2026-01-01"], ["2024-01-01", "2025-01-02"],
  ])("rejects %s to %s before querying", (from, to) => {
    expect(jobDateIssue(from, to)).toBeTruthy();
  });
});
