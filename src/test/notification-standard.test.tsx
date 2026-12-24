// Notification standard (docs/visual-refinement/NOTIFICATION_STANDARD.md):
// severity styling, permanent accessible dismissal, stacking without losing
// errors, duplicate suppression, severity-based durations, safe-area placement
// and no raw technical text in error toasts.
import { act, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/toaster";
import { TOAST_DURATION, reducer, toast } from "@/hooks/use-toast";
import {
  CONNECTION_MESSAGE, PERMISSION_MESSAGE, SERVER_MESSAGE, SESSION_MESSAGE, toUserMessage,
} from "@/lib/userFacingError";

function dismissAll() {
  act(() => {
    // Clear module state between tests via the public API.
    for (let i = 0; i < 5; i++) toast({ title: `flush-${i}` }).dismiss();
  });
  act(() => { vi.advanceTimersByTime(2000); });
}

describe("toUserMessage", () => {
  it.each([
    ["TypeError: Failed to fetch", CONNECTION_MESSAGE],
    ["Load failed", CONNECTION_MESSAGE],
    ["JWT expired", SESSION_MESSAGE],
    ['new row violates row-level security policy for table "jobs"', PERMISSION_MESSAGE],
    ['duplicate key value violates unique constraint "jobs_pkey"', SERVER_MESSAGE],
    ["PGRST116: JSON object requested, multiple (or no) rows returned", SERVER_MESSAGE],
    ["Cannot read properties of undefined (reading 'id')", SERVER_MESSAGE],
    ["Job 3f1c2b9a-1d2e-4f5a-9b8c-7d6e5f4a3b2c not found", SERVER_MESSAGE],
  ])("hides %j", (raw, expected) => expect(toUserMessage(raw)).toBe(expected));

  it("passes app-written messages through unchanged", () => {
    expect(toUserMessage("Enter a valid vehicle registration.")).toBe("Enter a valid vehicle registration.");
    expect(toUserMessage(new Error("Receipt upload failed."))).toBe("Receipt upload failed.");
  });

  it("uses the fallback for empty input", () => {
    expect(toUserMessage("")).toBe(SERVER_MESSAGE);
    expect(toUserMessage(undefined, "Inspection submission could not be completed.")).toBe(
      "Inspection submission could not be completed.",
    );
  });
});

describe("toast store", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { dismissAll(); vi.useRealTimers(); });

  it("keeps up to three, newest first, so an error is not replaced by the next toast", () => {
    let state = { toasts: [] as ReturnType<typeof reducer>["toasts"] };
    for (const id of ["1", "2", "3", "4"]) {
      state = reducer(state, { type: "ADD_TOAST", toast: { id, open: true, title: id } });
    }
    expect(state.toasts.map((t) => t.id)).toEqual(["4", "3", "2"]);
  });

  it("assigns a duration by severity unless the caller sets one", () => {
    expect(TOAST_DURATION.default).toBeLessThan(TOAST_DURATION.destructive);
    expect(TOAST_DURATION.critical).toBe(Infinity);
    expect(TOAST_DURATION.progress).toBe(Infinity);
    expect(TOAST_DURATION.offline).toBe(Infinity);
  });

  it("does not stack an identical open toast", () => {
    render(<Toaster />);
    act(() => {
      toast({ title: "Receipt upload failed", variant: "destructive" });
      toast({ title: "Receipt upload failed", variant: "destructive" });
    });
    expect(screen.getAllByText("Receipt upload failed")).toHaveLength(1);
  });

  it("replaces raw technical text in error toasts and keeps it in the console", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(<Toaster />);
    act(() => {
      toast({ title: "Delete failed", description: 'update or delete on table "jobs" violates foreign key constraint', variant: "destructive" });
    });
    expect(screen.getByText(SERVER_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(/violates foreign key/)).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("leaves non-error toasts' text alone", () => {
    render(<Toaster />);
    act(() => { toast({ title: "Saved", description: "status code 200 but fine" }); });
    expect(screen.getByText("status code 200 but fine")).toBeInTheDocument();
  });
});

describe("Toaster presentation", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { dismissAll(); vi.useRealTimers(); });

  it("renders a permanently visible, labelled close button that dismisses", () => {
    render(<Toaster />);
    act(() => { toast({ title: "Connection interrupted", variant: "offline" }); });
    const close = screen.getByRole("button", { name: "Dismiss notification" });
    expect(close.className).not.toMatch(/opacity-0/);
    fireEvent.click(close);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.queryByText("Connection interrupted")).toBeNull();
  });

  it("is never a solid red slab", () => {
    render(<Toaster />);
    act(() => { toast({ title: "Inspection submission could not be completed", variant: "destructive" }); });
    const el = screen.getByText("Inspection submission could not be completed").closest("li")!;
    expect(el.className).toMatch(/bg-card/);
    expect(el.className).not.toMatch(/(^|\s)bg-destructive(\s|$)/);
  });

  it("every variant floats on an opaque card base (dark soft tokens are translucent)", () => {
    render(<Toaster />);
    const variants = ["default", "success", "info", "warning", "destructive", "progress", "offline", "critical"] as const;
    for (const v of variants) {
      act(() => { dismissAll(); vi.advanceTimersByTime(2000); toast({ title: `Opaque ${v}`, variant: v }); });
      const el = screen.getByText(`Opaque ${v}`).closest("li")!;
      expect(el.className, v).toMatch(/(^|\s)bg-card(\s|$)/);
      expect(el.className, v).not.toMatch(/(^|\s)bg-(danger|warning|success|info)-soft(\s|$)/);
    }
  });

  it("places the viewport at the top, clear of the safe area", () => {
    render(<Toaster />);
    const viewport = document.querySelector("ol")!;
    expect(viewport.className).toMatch(/top-0/);
    expect(viewport.className).toMatch(/safe-area-inset-top/);
  });
});

describe("sanitizeErrorText keeps recovery guidance", () => {
  it("replaces only the technical clause", async () => {
    const { sanitizeErrorText } = await import("@/lib/userFacingError");
    expect(
      sanitizeErrorText('duplicate key value violates unique constraint "inspections_pkey" (23505) — your inspection and photos are saved. Open Pending Uploads to retry once the issue is fixed.'),
    ).toBe(`${SERVER_MESSAGE} Your inspection and photos are saved. Open Pending Uploads to retry once the issue is fixed.`);
  });
  it("leaves app-written text untouched", async () => {
    const { sanitizeErrorText } = await import("@/lib/userFacingError");
    const text = "Your changes have been saved locally and are awaiting synchronisation.";
    expect(sanitizeErrorText(text)).toBe(text);
  });
  it("maps a whole raw network error", async () => {
    const { sanitizeErrorText } = await import("@/lib/userFacingError");
    expect(sanitizeErrorText("TypeError: Failed to fetch")).toBe(CONNECTION_MESSAGE);
  });
});
