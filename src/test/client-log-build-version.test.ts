import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ insert: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null } }) },
    from: vi.fn(() => ({ insert: h.insert })),
  },
}));

import { normaliseBuild, APP_BUILD } from "@/lib/buildInfo";
import { installGlobalErrorHandlers, logClientEvent } from "@/lib/logger";

describe("build info", () => {
  it("shortens the commit and keeps the build time and environment", () => {
    expect(normaliseBuild({ commit: "451d9287d7a85bb19b4daeebcdeb69b29fb1eb00", builtAt: "2026-12-19T17:14:00.000Z", env: "production" }))
      .toEqual({ commit: "451d928", builtAt: "2026-12-19T17:14:00.000Z", env: "production" });
  });

  it("says unknown rather than guessing when the build was not stamped", () => {
    expect(normaliseBuild(undefined)).toEqual({ commit: "unknown", builtAt: null, env: "local" });
    expect(normaliseBuild({ commit: "  ", builtAt: "", env: "" })).toEqual({ commit: "unknown", builtAt: null, env: "local" });
  });

  it("falls back to unknown in tests, where nothing is injected", () => {
    expect(APP_BUILD.commit).toBe("unknown");
  });
});

describe("client log build stamp", () => {
  beforeEach(() => h.insert.mockReset().mockResolvedValue({ error: null }));

  it("records which build sent every client log", async () => {
    await logClientEvent("storage_probe_failed", "error", { message: "Storage round-trip mismatch", context: { attempt: 2 } });
    expect(h.insert).toHaveBeenCalledTimes(1);
    const row = h.insert.mock.calls[0][0];
    expect(row.context).toMatchObject({
      attempt: 2,
      app_build: APP_BUILD.commit,
      app_built_at: APP_BUILD.builtAt,
      app_env: APP_BUILD.env,
    });
  });

  it("does not let caller context overwrite the build stamp", async () => {
    await logClientEvent("x", "warn", { context: { app_build: "spoofed" } });
    expect(h.insert.mock.calls[0][0].context.app_build).toBe(APP_BUILD.commit);
  });
});

it("persists layout notices as info while retaining app exceptions and promise failures", async () => {
  h.insert.mockClear();
  const subscribe = vi.spyOn(window, "addEventListener").mockImplementation(() => {});
  try {
    installGlobalErrorHandlers();
    const listener = (name: string) => {
      const handler = subscribe.mock.calls.find(([type]) => type === name)?.[1];
      if (typeof handler !== "function") throw new Error("Missing listener " + name);
      return (event: Event) => Reflect.apply(handler, window, [event]);
    };
    const message = "ResizeObserver loop limit exceeded";
    listener("error")(new ErrorEvent("error", { message }));
    listener("error")(new ErrorEvent("error", { message, error: new Error(message) }));
    listener("unhandledrejection")(Object.assign(new Event("unhandledrejection"), { reason: new Error("upload failed") }));
    await vi.waitFor(() => expect(h.insert).toHaveBeenCalledTimes(3));
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({ event: "uncaught_error", severity: "info", message }));
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({ event: "uncaught_error", severity: "error", message }));
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({ event: "unhandled_promise_rejection", severity: "error", message: "upload failed" }));
  } finally {
    subscribe.mockRestore();
  }
});
