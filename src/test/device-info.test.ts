import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ insert: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null } }) }, from: vi.fn(() => ({ insert: h.insert })) },
}));

import { describeDevice, deviceLine } from "@/lib/deviceInfo";
import { logClientEvent } from "@/lib/logger";

const KHTML = "AppleWebKit/537.36 (KHTML, like Gecko)";

describe("describeDevice", () => {
  it.each([
    ["Samsung Internet, model in the user agent", `Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S911B) ${KHTML} SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36`, {}, 5,
      { device: "Samsung SM-S911B", os: "Android 14", browser: "Samsung Internet 27.0" }],
    ["Samsung Internet, model hidden", `Mozilla/5.0 (Linux; Android 10; K) ${KHTML} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`, {}, 5,
      { device: "Android phone", os: "Android", browser: "Samsung Internet 28.0" }],
    ["Chrome with the model from hints", `Mozilla/5.0 (Linux; Android 10; K) ${KHTML} Chrome/143.0.0.0 Mobile Safari/537.36`, { model: "SM-A546B", platformVersion: "15.0.0" }, 5,
      { device: "Samsung SM-A546B", os: "Android 15", browser: "Chrome 143" }],
    ["another make", `Mozilla/5.0 (Linux; Android 16; Pixel 7) ${KHTML} Chrome/143.0.0.0 Mobile Safari/537.36`, {}, 5,
      { device: "Pixel 7", os: "Android 16", browser: "Chrome 143" }],
    ["iPhone Safari", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1", {}, 5,
      { device: "iPhone", os: "iOS 18.2", browser: "Safari 18.2" }],
    ["iPhone home screen app", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", {}, 5,
      { device: "iPhone", os: "iOS 18.2", browser: "Safari" }],
    ["iPad posing as a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15", {}, 5,
      { device: "iPad", os: "iOS", browser: "Safari 18.2" }],
    ["Edge on Windows", `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${KHTML} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`, {}, 0,
      { device: "Computer", os: "Windows", browser: "Edge 143" }],
    ["something unrecognised", "", {}, 0, { device: "Computer", os: "unknown", browser: "unknown" }],
  ])("%s", (_name, ua, hints, touch, expected) => {
    expect(describeDevice(ua, hints, touch)).toEqual(expected);
  });
});

describe("client logs", () => {
  beforeEach(() => h.insert.mockReset().mockResolvedValue({ error: null }));

  it("always carry the device, which callers can't overwrite", async () => {
    await logClientEvent("x", "error", { context: { attempt: 2, device: "spoofed" } });
    expect(h.insert.mock.calls[0][0].context).toMatchObject({ attempt: 2 });
    expect(h.insert.mock.calls[0][0].context.device).not.toBe("spoofed");
  });

  it("read as one line, and older logs show nothing", () => {
    expect(deviceLine({ device: { device: "Samsung SM-S911B", os: "Android 14", browser: "Samsung Internet 27.0", installed: true } }))
      .toBe("Samsung SM-S911B · Android 14 · Samsung Internet 27.0 · home screen app");
    expect(deviceLine({ app_build: "abc" })).toBeNull();
    expect(deviceLine(null)).toBeNull();
  });
});
