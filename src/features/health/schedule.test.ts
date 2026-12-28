// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleReports } from "./schedule";

describe("queue reporting", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
  it("staggers the first reading, recovers from transport errors and stops on sign-out", async () => {
    const report = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const stop = scheduleReports("driver", report);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(report).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_001);
    expect(report).toHaveBeenCalledWith("driver");
    await vi.advanceTimersByTimeAsync(255_000);
    expect(report).toHaveBeenCalledTimes(2);
    stop();
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(report).toHaveBeenCalledTimes(2);
  });
  it("skips offline and hidden tabs, prevents overlapping requests and cancels pending startup", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const report = vi.fn(async () => {});
    const stop = scheduleReports("driver", report);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(report).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    hidden.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));
    expect(report).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
    expect(report).toHaveBeenCalledOnce();
    stop();
    scheduleReports("next", report)();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(report).toHaveBeenCalledOnce();
  });
});
