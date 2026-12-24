// Locks the application-wide status colour map to the approved rules
// (docs/visual-refinement/STATUS_COLOUR_MAP.md). Display only.
import { describe, expect, it } from "vitest";
import {
  TONE_CLASS, TONE_HEX, abortTone, expenseTone, invoiceTone, jobStatusTone, motTone,
  settlementTone, uploadTone, type StatusTone,
} from "@/lib/statusTones";
import { JOB_STATUS, getStatusStyle } from "@/lib/statusConfig";

describe("approved status map", () => {
  const cases: [string, StatusTone, StatusTone][] = [
    ["MOT valid", motTone("valid"), "success"],
    ["MOT exempt", motTone("exempt"), "success"],
    ["MOT expiring soon", motTone("expiring"), "warning"],
    ["MOT expired", motTone("expired"), "danger"],
    ["Unassigned job (new)", jobStatusTone(JOB_STATUS.NEW), "neutral"],
    ["Unassigned job (ready)", jobStatusTone(JOB_STATUS.READY_FOR_PICKUP), "neutral"],
    ["Assigned job", jobStatusTone(JOB_STATUS.ASSIGNED), "info"],
    ["In transit", jobStatusTone(JOB_STATUS.IN_TRANSIT), "info"],
    ["Completed job", jobStatusTone(JOB_STATUS.COMPLETED), "success"],
    ["Aborted job", jobStatusTone(JOB_STATUS.ABORTED), "neutral"],
    ["Abort requested", abortTone("pending_review"), "warning"],
    ["Routine expense review", expenseTone("submitted"), "neutral"],
    ["Expense approved", expenseTone("approved"), "success"],
    ["Expense rejected", expenseTone("rejected"), "danger"],
    ["Invoice paid", invoiceTone("paid"), "success"],
    ["Invoice overdue", invoiceTone("overdue"), "danger"],
    ["Uploading", uploadTone("uploading"), "info"],
    ["Upload retrying", uploadTone("failed"), "warning"],
    ["Upload failed", uploadTone("failed_needs_attention"), "danger"],
    ["Evidence synced", uploadTone("synced"), "success"],
    ["Routine settlement draft", settlementTone("draft"), "neutral"],
    ["Settlement approved", settlementTone("approved"), "success"],
    ["Settlement paid", settlementTone("fully_paid"), "success"],
    ["Overdue payment", settlementTone("overdue"), "danger"],
  ];
  it.each(cases)("%s", (_name, actual, expected) => expect(actual).toBe(expected));

  it("never treats a routine pending state as a warning", () => {
    expect(jobStatusTone(JOB_STATUS.PENDING)).toBe("neutral");
    expect(expenseTone("pending")).toBe("neutral");
    expect(settlementTone("partially_paid")).toBe("neutral");
  });

  it("unknown values fall back to neutral", () => {
    expect(jobStatusTone("something_new")).toBe("neutral");
    expect(jobStatusTone(undefined)).toBe("neutral");
    expect(settlementTone(null)).toBe("neutral");
  });
});

describe("job badges use the tone map and keep labels", () => {
  it("every job status carries a tone matching jobStatusTone and its hex pair", () => {
    for (const s of Object.values(JOB_STATUS)) {
      const style = getStatusStyle(s);
      expect(style.tone).toBe(jobStatusTone(s));
      expect({ backgroundColor: style.backgroundColor, color: style.color }).toEqual(TONE_HEX[style.tone]);
    }
  });
  it("labels are unchanged", () => {
    expect(getStatusStyle(JOB_STATUS.ASSIGNED).label).toBe("ASSIGNED");
    expect(getStatusStyle(JOB_STATUS.ABORTED).label).toBe("ABORTED");
    expect(getStatusStyle(JOB_STATUS.POD_READY).label).toBe("COMPLETED");
  });
});

describe("tone classes", () => {
  it("only use semantic tokens (no raw palette colours)", () => {
    for (const cls of Object.values(TONE_CLASS)) {
      expect(cls).not.toMatch(/\b(red|orange|amber|yellow|green|emerald|blue|indigo|purple)-\d/);
    }
  });
});
