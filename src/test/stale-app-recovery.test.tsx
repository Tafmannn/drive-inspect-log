import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/logger", () => ({ logClientEvent: vi.fn() }));
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { isUsableAppFile } from "@/lib/precacheGuard";
import { claimAutomaticRecovery, isStaleAppError, recoverStaleApp } from "@/lib/staleAppRecovery";

const SAFARI = "'text/html' is not a valid JavaScript MIME type.";
const deleteCache = vi.fn(async () => true);
let sw: EventTarget & { getRegistration: () => Promise<unknown> };
let online = true;

const setup = (registration: Record<string, unknown>) => {
  sw = Object.assign(new EventTarget(), { getRegistration: async () => ({ update: async () => {}, installing: null, waiting: null, ...registration }) });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: sw });
};

beforeEach(() => {
  sessionStorage.clear();
  deleteCache.mockClear();
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  vi.stubGlobal("caches", { keys: async () => ["workbox-precache-v2-x", "other"], delete: deleteCache });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("stale app recovery", () => {
  it("recognises each browser's wording and nothing else", () => {
    expect(isStaleAppError(new TypeError(SAFARI))).toBe(true);
    expect(isStaleAppError(new TypeError("Failed to fetch dynamically imported module: https://x/a.js"))).toBe(true);
    expect(isStaleAppError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isStaleAppError(new Error("Cannot read properties of undefined"))).toBe(false);
  });

  it("switches to a waiting version before reloading, keeping its files", async () => {
    const reload = vi.fn();
    const postMessage = vi.fn(() => { expect(reload).not.toHaveBeenCalled(); sw.dispatchEvent(new Event("controllerchange")); });
    setup({ waiting: { postMessage } });
    await recoverStaleApp(reload, 500);
    expect(postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(deleteCache).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("with no newer version, drops only the saved app files", async () => {
    const reload = vi.fn();
    setup({});
    await recoverStaleApp(reload, 50);
    expect(deleteCache.mock.calls).toEqual([["workbox-precache-v2-x"]]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("never drops the saved app while offline", async () => {
    online = false;
    const reload = vi.fn();
    setup({});
    await recoverStaleApp(reload, 50);
    expect(deleteCache).not.toHaveBeenCalled();
  });

  it("runs by itself only once a minute, so it cannot loop", () => {
    expect(claimAutomaticRecovery(100_000)).toBe(true);
    expect(claimAutomaticRecovery(110_000)).toBe(false);
    expect(claimAutomaticRecovery(161_000)).toBe(true);
  });

  it("shows the update screen instead of the raw error", () => {
    sessionStorage.setItem("axentra.staleAppRecovery.at", String(Date.now()));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Broken = () => { throw new TypeError(SAFARI); };
    render(<AppErrorBoundary><Broken /></AppErrorBoundary>);
    expect(screen.getByRole("button", { name: "Update" })).toBeEnabled();
    expect(screen.queryByText(SAFARI)).toBeNull();
  });
});

it("never saves the home page in place of an app file", () => {
  const res = (type: string, status = 200) => new Response("x", { status, headers: { "content-type": type } });
  expect(isUsableAppFile("https://x/assets/App-old.js", res("text/html; charset=utf-8"))).toBe(false);
  expect(isUsableAppFile("https://x/assets/App.js", res("application/javascript"))).toBe(true);
  expect(isUsableAppFile("https://x/index.html", res("text/html"))).toBe(true);
  expect(isUsableAppFile("https://x/assets/App.js", res("application/javascript", 503))).toBe(false);
});
