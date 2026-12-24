import { describe, expect, it } from "vitest";
import { escalationLevel, exceptionsTile } from "@/features/attention/escalation";

const NOW = Date.parse("2026-01-10T12:00:00Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

describe("escalationLevel", () => {
  it("never escalates medium or low items, however old", () => {
    expect(escalationLevel("medium", ago(120), NOW)).toBe("none");
    expect(escalationLevel("low", ago(500), NOW)).toBe("none");
  });
  it.each(["high", "critical"] as const)("escalates %s items at 24h and 72h", (severity) => {
    expect(escalationLevel(severity, ago(23), NOW)).toBe("none");
    expect(escalationLevel(severity, ago(24), NOW)).toBe("escalated");
    expect(escalationLevel(severity, ago(72), NOW)).toBe("urgent");
  });
});

describe("exceptionsTile", () => {
  it("counts every open item without going red for medium/low", () => {
    expect(exceptionsTile(["medium", "medium", "low"])).toEqual({ value: 3, variant: "default" });
    expect(exceptionsTile([])).toEqual({ value: 0, variant: "default" });
  });
  it("goes red when any item is high or critical", () => {
    expect(exceptionsTile(["medium", "high"])).toEqual({ value: 2, variant: "destructive" });
    expect(exceptionsTile(["critical"])).toEqual({ value: 1, variant: "destructive" });
  });
});
