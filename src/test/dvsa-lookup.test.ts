import { describe, expect, it, vi } from "vitest";
import { createDvsaLookup, parseDvsaVehicle } from "../../supabase/functions/vehicle-lookup/dvsa";
const raw = { registration: "CE75YXO", make: "CITROEN", model: "C3", registrationDate: "2025-09-01", motTestDueDate: "2028-09-01", motTests: [] };
const config: Record<string, string> = {
  DVSA_ENABLED: "true", DVSA_API_KEY: "test-key", DVSA_CLIENT_ID: "test-id", DVSA_CLIENT_SECRET: "test-secret",
  DVSA_SCOPE: "https://tapi.dvsa.gov.uk/.default", DVSA_TOKEN_URL: "https://login.microsoftonline.com/test-tenant/oauth2/v2.0/token"
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
describe("optional DVSA provider", () => {
  it("requires explicit enablement and never fetches otherwise", async () => {
    const request = vi.fn<typeof fetch>();
    expect(await createDvsaLookup(() => undefined, request)("CE75YXO")).toEqual({ status: "disabled" });
    expect(request).not.toHaveBeenCalled();
  });
  it("requires all credentials", async () => {
    const request = vi.fn<typeof fetch>();
    expect(await createDvsaLookup(k => k === "DVSA_ENABLED" ? "true" : undefined, request)("CE75YXO")).toEqual({ status: "not_configured" });
    expect(request).not.toHaveBeenCalled();
  });
  it("refuses untrusted token endpoints", async () => {
    const request = vi.fn<typeof fetch>();
    expect(await createDvsaLookup(k => k === "DVSA_TOKEN_URL" ? "https://example.com/token" : config[k], request)("CE75YXO")).toEqual({ status: "not_configured" });
    expect(request).not.toHaveBeenCalled();
  });
  it("checks registration identity and never derives first MOT from vehicle age", () => {
    expect(parseDvsaVehicle(raw, "CE75 YXO")?.firstMotDueDate).toBe("2028-09-01");
    expect(parseDvsaVehicle(raw, "XX99ZZZ")).toBeNull();
    expect(parseDvsaVehicle({ ...raw, motTestDueDate: undefined }, "CE75YXO")?.firstMotDueDate).toBeNull();
    expect(parseDvsaVehicle({ ...raw, motTestDueDate: "2028-02-30" }, "CE75YXO")?.firstMotDueDate).toBeNull();
  });
  it("caches the token and sends authorization headers", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ access_token: "fake-token", expires_in: 3600 })).mockResolvedValueOnce(json(raw)).mockResolvedValueOnce(json(raw));
    const lookup = createDvsaLookup(k => config[k], request);
    expect((await lookup("CE75YXO")).status).toBe("ok");
    expect((await lookup("CE75YXO")).status).toBe("ok");
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[1][1]?.headers).toMatchObject({ Authorization: "Bearer fake-token", "X-API-Key": "test-key" });
  });
  it("isolates service outages and not-found responses", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ access_token: "fake-token", expires_in: 3600 })).mockResolvedValueOnce(json({}, 404)).mockRejectedValueOnce(new Error("network"));
    const lookup = createDvsaLookup(k => config[k], request);
    expect((await lookup("CE75YXO")).status).toBe("not_found");
    expect((await lookup("CE75YXO")).status).toBe("unavailable");
  });
  it("never returns mismatched records", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ access_token: "fake-token", expires_in: 3600 })).mockResolvedValueOnce(json({ ...raw, registration: "ZZ99ZZZ" }));
    expect((await createDvsaLookup(k => config[k], request)("CE75YXO")).status).toBe("invalid_response");
  });
});
