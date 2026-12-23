/**
 * Production logged "Storage round-trip mismatch" probe failures on healthy
 * phones: overlapping probes shared one IndexedDB key, so one probe read
 * another's value (or nothing, after the other's delete) and blocked the
 * inspection submit. Each step here yields to the event loop, like real
 * IndexedDB, so concurrent probes genuinely interleave.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ data: new Map<string, unknown>(), log: vi.fn() }));
const tick = () => new Promise((r) => setTimeout(r, 0));

vi.mock("idb-keyval", () => ({
  createStore: () => ({}),
  set: async (k: string, v: unknown) => { await tick(); h.data.set(k, v); },
  get: async (k: string) => { await tick(); return h.data.get(k); },
  del: async (k: string) => { await tick(); h.data.delete(k); },
}));
vi.mock("@/lib/logger", () => ({ logClientEvent: h.log }));

import { probeLocalStorageHealth } from "@/lib/storageDiagnostics";

beforeEach(() => { h.data.clear(); h.log.mockReset(); });

describe("probeLocalStorageHealth", () => {
  it("a single probe on healthy storage is ok and leaves nothing behind", async () => {
    expect(await probeLocalStorageHealth()).toEqual({ status: "ok" });
    expect(h.data.size).toBe(0);
    expect(h.log).not.toHaveBeenCalled();
  });

  it("overlapping probes on healthy storage never report a round-trip mismatch", async () => {
    const results = await Promise.all([probeLocalStorageHealth(), probeLocalStorageHealth(), probeLocalStorageHealth()]);
    expect(results).toEqual([{ status: "ok" }, { status: "ok" }, { status: "ok" }]);
    expect(h.log).not.toHaveBeenCalled();
    expect(h.data.size).toBe(0);
  });

  it("still blocks when storage really returns the wrong value", async () => {
    const realGet = h.data.get.bind(h.data);
    vi.spyOn(h.data, "get").mockImplementation((k: string) => (realGet(k) === undefined ? undefined : "corrupted"));
    const result = await probeLocalStorageHealth();
    expect(result.status).toBe("blocked");
    expect(h.log).toHaveBeenCalledWith("storage_probe_failed", "error", expect.anything());
  });
});
