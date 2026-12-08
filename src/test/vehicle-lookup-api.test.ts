/**
 * DVLA lookup client: never claims success on failure, maps server error codes
 * to plain-English text that keeps MOT/tax "unverified", and requires a session.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: { access_token: "tok" } as { access_token: string } | null,
  invoke: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: h.session } }) },
    functions: { invoke: (...a: unknown[]) => h.invoke(...a) },
  },
}));

import { lookupErrorMessage, lookupVehicle } from "@/lib/vehicleLookupApi";

beforeEach(() => {
  h.session = { access_token: "tok" };
  h.invoke.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("lookupVehicle", () => {
  it("refuses without a session and never calls the function", async () => {
    h.session = null;
    expect(await lookupVehicle("AB12 CDE")).toEqual({ success: false, error: "Please sign in again before using DVLA lookup." });
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it("sends the trimmed registration with the caller's token and returns the server result", async () => {
    const ok = { success: true, registration: "AB12CDE", make: "FORD", motStatus: "Valid", checkedAt: "2026-11-26T10:00:00Z" };
    h.invoke.mockResolvedValue({ data: ok, error: null });
    expect(await lookupVehicle("  AB12 CDE ")).toEqual(ok);
    expect(h.invoke).toHaveBeenCalledWith("vehicle-lookup", {
      body: { registration: "AB12 CDE" },
      headers: { Authorization: "Bearer tok" },
    });
  });

  it("asks the user to sign in again on a 401 from the gateway", async () => {
    h.invoke.mockResolvedValue({ data: null, error: { message: "Edge Function returned a non-2xx status code: 401" } });
    expect((await lookupVehicle("AB12CDE")).error).toBe("Please sign in again before using DVLA lookup.");
  });

  it("reports any other transport failure generically", async () => {
    h.invoke.mockResolvedValue({ data: null, error: { message: "500" } });
    expect(await lookupVehicle("AB12CDE")).toEqual({ success: false, error: "DVLA lookup failed. Please try again." });
  });

  it.each([
    ["DVLA_UNAVAILABLE", /not responding.*unverified/],
    ["DVLA_AUTH_FAILED", /authentication failed/],
    ["DVLA_INVALID_RESPONSE", /unreadable.*unverified/],
    ["DVLA_ERROR", /could not check.*unverified/],
    ["BAD_REG", /valid registration/],
    ["INTERNAL", /Please try again/],
  ])("maps server code %s to user-facing text without claiming success", async (code, text) => {
    h.invoke.mockResolvedValue({ data: { success: false, error: code }, error: null });
    const res = await lookupVehicle("AB12CDE");
    expect(res.success).toBe(false);
    expect(res.error).toMatch(text);
    expect(res).not.toHaveProperty("motStatus");
  });

  it("preserves independent history when DVLA fails but never claims tax verification", async () => {
    const motHistory = {status:"available",registration:"AB12CDE",tests:[]};
    h.invoke.mockResolvedValue({data:{success:false,error:"DVLA_UNAVAILABLE",registration:"AB12CDE",motHistory,taxStatus:"Taxed"},error:null});
    const result = await lookupVehicle("AB12CDE");
    expect(result).toMatchObject({success:false,registration:"AB12CDE",motHistory});
    expect(result).not.toHaveProperty("taxStatus");
  });

  it.each([
    [401, /sign in again/],
    [403, /cannot use vehicle lookup/],
    [429, /Too many vehicle checks/],
    [500, /DVLA lookup failed/],
  ])("reads the HTTP %i status from the function error context", async (status, text) => {
    h.invoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", message: "Edge Function returned a non-2xx status code", context: new Response("{}", { status }) } });
    const res = await lookupVehicle("AB12CDE");
    expect(res.success).toBe(false);
    expect(res.error).toMatch(text);
  });

  it("keeps the DVLA status code for the verification display", async () => {
    h.invoke.mockResolvedValue({ data: { success: false, error: "DVLA_NOT_CONFIGURED", dvlaStatus: "not_configured", registration: "AB12CDE" }, error: null });
    expect(await lookupVehicle("AB12CDE")).toMatchObject({ dvlaStatus: "not_configured", error: expect.stringMatching(/not set up/) });
  });

  it("passes through messages it does not know", () => {
    expect(lookupErrorMessage("SOME_NEW_CODE")).toBe("SOME_NEW_CODE");
  });
});

describe("recent lookup handoff", () => {
  it("shares an in-flight lookup for the same normalised registration", async () => {
    const result = { success: true, registration: "CD22EFG", motStatus: "Valid" };
    h.invoke.mockResolvedValue({ data: result, error: null });
    const [first, second] = await Promise.all([
      lookupVehicle("CD22 EFG"),
      lookupVehicle("cd22efg", { reuseRecent: true }),
    ]);
    expect(first).toEqual(result);
    expect(second).toEqual(result);
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });
  it("reuses same-session checks across screens but manual checks refresh", async () => {
    const result = { success: false, registration: "XY12ABC", error: "DVLA_UNAVAILABLE", motHistory: { status: "available", registration: "XY12ABC", checkedAt: new Date().toISOString(), tests: [] } };
    h.invoke.mockResolvedValue({ data: result, error: null });
    const first = await lookupVehicle("XY12 ABC");
    const next = await lookupVehicle("XY12ABC", { reuseRecent: true });
    expect(next).toEqual(first);
    expect(h.invoke).toHaveBeenCalledTimes(1);
    await lookupVehicle("XY12ABC");
    expect(h.invoke).toHaveBeenCalledTimes(2);
    h.session = { access_token: "other" };
    await lookupVehicle("XY12ABC", { reuseRecent: true });
    expect(h.invoke).toHaveBeenCalledTimes(3);
  });
});
