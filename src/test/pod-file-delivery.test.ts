// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadPodFile, sharePodFile } from "@/lib/podFileDelivery";

const pdf = new File(["%PDF-1.4\nexample\n%%EOF"], "AXENTRA_POD_AX0063_OV66BKY_2026-07-12.pdf", { type: "application/pdf" });
const createObjectURL = vi.fn(() => "blob:pod-test");
const revokeObjectURL = vi.fn();
const share = vi.fn<() => Promise<void>>();
const canShare = vi.fn();
let clicked: { name: string; url: string; connected: boolean }[];

beforeEach(() => {
  vi.useFakeTimers();
  clicked = [];
  share.mockReset().mockResolvedValue(undefined);
  canShare.mockReset().mockReturnValue(true);
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
  Object.defineProperty(navigator, "canShare", { value: canShare, configurable: true });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ name: this.download, url: this.href, connected: this.isConnected });
  });
});

afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "share");
  Reflect.deleteProperty(navigator, "canShare");
});

describe("POD PDF delivery", () => {
  it("shares only the original File, with no text, URL or title", async () => {
    expect(await sharePodFile(pdf)).toBe("shared");
    expect(canShare).toHaveBeenCalledWith({ files: [pdf] });
    expect(share).toHaveBeenCalledExactlyOnceWith({ files: [pdf] });
    expect(clicked).toEqual([]);
  });

  it("downloads the real file by its named PDF without opening a share sheet", () => {
    downloadPodFile(pdf);
    expect(createObjectURL).toHaveBeenCalledWith(pdf);
    expect(clicked).toEqual([{ name: pdf.name, url: "blob:pod-test", connected: true }]);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(share).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:pod-test");
  });

  it("falls back to a named PDF download when file sharing is not supported", async () => {
    canShare.mockReturnValue(false);
    expect(await sharePodFile(pdf)).toBe("downloaded");
    expect(share).not.toHaveBeenCalled();
    expect(clicked[0]?.name).toBe(pdf.name);
  });

  it("downloads the PDF when the Web Share API is absent", async () => {
    Reflect.deleteProperty(navigator, "share");
    expect(await sharePodFile(pdf)).toBe("downloaded");
    expect(clicked[0]?.name).toBe(pdf.name);
  });

  it("does not download or share anything else when the user cancels the share sheet", async () => {
    share.mockRejectedValue(new DOMException("Cancelled", "AbortError"));
    expect(await sharePodFile(pdf)).toBe("cancelled");
    expect(clicked).toEqual([]);
  });

  it("propagates share errors so the ready PDF stays available for explicit download", async () => {
    share.mockRejectedValue(new DOMException("Activation expired", "NotAllowedError"));
    await expect(sharePodFile(pdf)).rejects.toThrow("Activation expired");
    expect(clicked).toEqual([]);
  });
});
