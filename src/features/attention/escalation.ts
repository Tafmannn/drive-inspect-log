import type { ExceptionSeverity } from "./types/exceptionTypes";

export type EscalationLevel = "urgent" | "escalated" | "none";

export const isHighSeverity = (severity: ExceptionSeverity): boolean =>
  severity === "critical" || severity === "high";

/**
 * Age only escalates items that are already high or critical. Medium/low items
 * show their age and nothing more: some of them (e.g. uninvoiced jobs) are
 * days old before they are first raised, so age alone would mark them all.
 */
export function escalationLevel(
  severity: ExceptionSeverity,
  createdAt: string,
  nowMs: number = Date.now(),
): EscalationLevel {
  if (!isHighSeverity(severity)) return "none";
  const hrs = (nowMs - new Date(createdAt).getTime()) / 3_600_000;
  if (hrs >= 72) return "urgent";
  if (hrs >= 24) return "escalated";
  return "none";
}

/** Exceptions tile: counts every open item, red only when one is high or critical. */
export function exceptionsTile(severities: ExceptionSeverity[]): {
  value: number;
  variant: "destructive" | "default";
} {
  return {
    value: severities.length,
    variant: severities.some(isHighSeverity) ? "destructive" : "default",
  };
}
