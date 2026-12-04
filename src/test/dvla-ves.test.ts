/**
 * DVLA VES client (supabase/functions/_shared/dvlaVes.ts) — controlled fixtures
 * (MOCKED, not live). Covers taxed / untaxed / SORN, not found, missing and invalid
 * credentials, rate limit, outage, timeout and malformed responses.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DVLA_ENDPOINT, lookupDvla, parseDvlaVehicle } from "../../supabase/functions/_shared/dvlaVes";

beforeAll(() => vi.stubGlobal("AbortSignal", { timeout: () => new AbortController().signal }));
afterAll(() => vi.unstubAllGlobals());

const NOW = Date.parse("2026-12-04T10:00:00Z");
const vehicle = (over: Record<string, unknown> = {}) => ({
  registrationNumber: "AB21CDE", make: "LAND ROVER", colour: "WHITE", yearOfManufacture: 2016, fuelType: "DIESEL",
  engineCapacity: 1999, taxStatus: "Taxed", taxDueDate: "2027-05-01", motStatus: "Valid", motExpiryDate: "2027-02-08",
  markedForExport: false, monthOfFirstRegistration: "2016-09", ...over,
});
function run(response: Response | Error, opts: { key?: string } = { key: "fake-dvla-key" }) {
  const key = opts.key;
  const fetcher = vi.fn(async () => { if (response instanceof Error) throw response; return response; });
  const log = vi.fn();
  return { promise: lookupDvla("AB21CDE", key, fetcher as unknown as typeof fetch, () => NOW, log), fetcher, log };
}

describe("DVLA VES mapping", () => {
  it("maps a taxed vehicle and keeps DVLA semantics", async () => {
    const { promise, fetcher } = run(Response.json(vehicle()));
    const r = await promise;
    expect(r).toMatchObject({ success: true, dvlaStatus: "available", registration: "AB21CDE", make: "LAND ROVER", colour: "WHITE", year: "2016",
      fuelType: "DIESEL", engineCapacity: 1999, taxStatus: "Taxed", taxDueDate: "2027-05-01", motStatus: "Valid", motExpiryDate: "2027-02-08",
      markedForExport: false, markedAsScrapped: null, checkedAt: "2026-12-04T10:00:00.000Z" });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(DVLA_ENDPOINT);
    expect(JSON.parse(String(init.body))).toEqual({ registrationNumber: "AB21CDE" });
    expect(init.redirect).toBe("error");
  });
  it.each([["Untaxed"], ["SORN"], ["Not Taxed for on Road Use"]])("passes %s through unchanged for the compliance rules", async (taxStatus) => {
    expect((await run(Response.json(vehicle({ taxStatus, taxDueDate: undefined }))).promise)).toMatchObject({ success: true, taxStatus, taxDueDate: null });
  });
  it("derives year from first registration and drops invalid dates", () => {
    const r = parseDvlaVehicle(vehicle({ yearOfManufacture: undefined, taxDueDate: "2027-13-45", motExpiryDate: "soon" }), "AB21CDE", "t");
    expect(r).toMatchObject({ year: "2016", taxDueDate: null, motExpiryDate: null });
    expect(parseDvlaVehicle(vehicle({ yearOfManufacture: undefined, monthOfFirstRegistration: 42 }), "AB21CDE", "t").year).toBe("");
  });
  it("rejects another vehicle's record and malformed bodies", () => {
    expect(parseDvlaVehicle(vehicle({ registrationNumber: "ZZ99ZZZ" }), "AB21CDE", "t")).toMatchObject({ success: false, dvlaStatus: "invalid_response" });
    for (const body of [null, [], "text", 7]) expect(parseDvlaVehicle(body, "AB21CDE", "t").dvlaStatus).toBe("invalid_response");
  });
});

describe("DVLA VES failures never return a partial record", () => {
  it.each([
    [404, "not_found", "Vehicle not found"],
    [400, "bad_request", "DVLA_ERROR"],
    [401, "auth_failed", "DVLA_AUTH_FAILED"],
    [403, "auth_failed", "DVLA_AUTH_FAILED"],
    [429, "rate_limited", "DVLA_RATE_LIMITED"],
    [500, "unavailable", "DVLA_UNAVAILABLE"],
    [503, "unavailable", "DVLA_UNAVAILABLE"],
  ])("HTTP %i → %s", async (status, dvlaStatus, error) => {
    const { promise, log } = run(new Response(JSON.stringify({ errors: [{ detail: "AB21CDE echoed secret" }] }), { status }));
    const r = await promise;
    expect(r).toEqual({ success: false, dvlaStatus, error });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/AB21CDE|secret|fake-dvla-key/);
  });
  it("reports a missing key as not configured, logs why, and makes no request", async () => {
    const { promise, fetcher, log } = run(Response.json(vehicle()), {});
    expect(await promise).toEqual({ success: false, dvlaStatus: "not_configured", error: "DVLA_NOT_CONFIGURED" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("not configured"));
  });
  it("treats timeouts and network errors as unavailable", async () => {
    const timeout = Object.assign(new Error("signal timed out"), { name: "TimeoutError" });
    const { promise, log } = run(timeout);
    expect(await promise).toMatchObject({ success: false, dvlaStatus: "unavailable" });
    expect(log).toHaveBeenCalledWith("DVLA unreachable: TimeoutError");
  });
  it("treats non-JSON 200 bodies as invalid", async () => {
    expect((await run(new Response("<html>", { status: 200 })).promise).dvlaStatus).toBe("invalid_response");
  });
});
