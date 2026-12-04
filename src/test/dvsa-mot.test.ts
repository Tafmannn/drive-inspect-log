import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { createDvsaClient, parseMotHistory } from "../../supabase/functions/_shared/dvsaMot";
import { historyWarnings, readings } from "@/lib/motHistory";

// jsdom does not provide the Deno/modern Node AbortSignal.timeout static.
beforeAll(() => vi.stubGlobal("AbortSignal", { timeout: () => new AbortController().signal }));
afterAll(() => vi.unstubAllGlobals());

const config = { apiKey: "fake-key", clientId: "fake-id", clientSecret: "fake-secret", scope: "https://tapi.dvsa.gov.uk/.default", tokenUrl: "https://login.microsoftonline.com/example/oauth2/v2.0/token" };
const checked = "2026-12-04T09:00:00Z";
const test = (completedDate: string, result = "PASSED", mileage = "50000", unit = "MI") => ({
  completedDate, testResult: result, expiryDate: "2027-12-01", odometerValue: mileage, odometerUnit: unit, odometerResultType: "READ", defects: [],
});
const sample = { registration: "AB21CDE", make: "FORD", model: "FOCUS", motTests: [test("2025-12-01","FAILED","40000"), test("2026-12-01")] };
const token = (access_token = "fake-token") => Response.json({ access_token, expires_in: 3600 });
const response = () => Response.json(sample);
describe("DVSA response normalization", () => {
  it("sorts tests and retains original units, without inferring live validity", () => {
    const history = parseMotHistory(sample, "AB21CDE", checked);
    expect(history.status).toBe("available");
    expect(history.tests?.map(t => t.result)).toEqual(["PASSED", "FAILED"]);
    expect(historyWarnings(history)).toEqual([]);
  });
  it("uses first test due and does not treat an unknown recall as clear", () => {
    const h = parseMotHistory({registration:"AB21CDE",motTestDueDate:"2029-01-01",hasOutstandingRecall:"Unknown"}, "AB21CDE", checked);
    expect(h).toMatchObject({status:"available",firstMotDueDate:"2029-01-01",outstandingRecall:"unknown",tests:null});
    expect(parseMotHistory({...sample,hasOutstandingRecall:"Yes"}, "AB21CDE", checked).outstandingRecall).toBe("yes");
  });
  it("rejects mismatched, malformed or corrupt records", () => {
    for (const input of [null, [], {...sample, registration:"XX99ZZZ"}, {...sample, motTests: {}}, {...sample, motTests:[{}]}]) {
      expect(parseMotHistory(input, "AB21CDE", checked).status).toBe("invalid_response");
    }
  });
  it("distinguishes empty history, missing history and no valid odometer", () => {
    expect(parseMotHistory({...sample, motTests:[]}, "AB21CDE", checked).tests).toEqual([]);
    expect(parseMotHistory({...sample, motTests:undefined}, "AB21CDE", checked).tests).toBeNull();
    const h = parseMotHistory({...sample, motTests:[{...test("2026-12-01"), odometerResultType:"NO_ODOMETER"}]}, "AB21CDE", checked);
    expect(h.tests?.[0].mileage).toBeNull();
    expect(readings(h)).toEqual([]);
  });
  it("handles mixed mileage units and flags decreases for review only", () => {
    const h = parseMotHistory({...sample,motTests:[test("2025-12-01","PASSED","80000","KM"),test("2026-12-01","PASSED","40000")]}, "AB21CDE", checked);
    expect(readings(h)[0].miles).toBeCloseTo(49709.7,0);
    expect(historyWarnings(h,"35000")).toHaveLength(2);
    expect(historyWarnings(h,"")).toHaveLength(1);
  });
  it("distinguishes historical dangerous defects from latest test", () => {
    const bad = {...test("2025-12-01","FAILED"), defects:[{type:"DANGEROUS",text:"Historical tyre defect",dangerous:false}]};
    const h = parseMotHistory({...sample,motTests:[bad,test("2026-12-01")]}, "AB21CDE", checked);
    expect(h.tests?.[1].defects?.[0].dangerous).toBe(true);
    expect(historyWarnings(h)).toEqual([]);
    expect(historyWarnings({...h,tests:[h.tests![1]]})).toHaveLength(2);
  });
});
describe("DVSA service authentication", () => {
  it("deduplicates concurrent requests and caches tokens; sends headers only to approved origins", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(token()).mockResolvedValueOnce(response()).mockResolvedValueOnce(response());
    const client = createDvsaClient(config, fetcher);
    const [a,b] = await Promise.all([client.lookup("AB21 CDE"),client.lookup("ab21cde")]);
    expect(a).toEqual(b);
    expect(a.status).toBe("available");
    await client.lookup("AB21CDE");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[0][0]).toBe(config.tokenUrl);
    expect(String(fetcher.mock.calls[0][1]?.body)).toContain("grant_type=client_credentials");
    expect(fetcher.mock.calls[1][0]).toBe("https://history.mot.api.gov.uk/v1/trade/vehicles/registration/AB21CDE");
    expect(fetcher.mock.calls[1][1]?.headers).toMatchObject({Authorization:"Bearer fake-token","X-API-Key":"fake-key"});
  });
  it("refreshes at actual token expiry", async () => {
    let now=0;
    const f=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({access_token:"a",expires_in:10})).mockResolvedValueOnce(response()).mockResolvedValueOnce(token("b")).mockResolvedValueOnce(response());
    const c=createDvsaClient(config,f,()=>now);
    await c.lookup("AB21CDE"); now=10000; await c.lookup("AB21CDE");
    expect(f).toHaveBeenCalledTimes(4);
    expect(f.mock.calls[3][1]?.headers).toMatchObject({Authorization:"Bearer b"});
  });
  it("refreshes once on expired token, but does not retry bad API keys", async () => {
    const f=vi.fn<typeof fetch>().mockResolvedValueOnce(token()).mockResolvedValueOnce(Response.json({errorCode:"MOTH-FB-02"},{status:403})).mockResolvedValueOnce(token("new")).mockResolvedValueOnce(response());
    expect((await createDvsaClient(config,f).lookup("AB21CDE")).status).toBe("available"); expect(f).toHaveBeenCalledTimes(4);
    const bad=vi.fn<typeof fetch>().mockResolvedValueOnce(token()).mockResolvedValueOnce(Response.json({errorCode:"MOTH-FB-03"},{status:403}));
    expect((await createDvsaClient(config,bad).lookup("AB21CDE")).status).toBe("auth_failed"); expect(bad).toHaveBeenCalledTimes(2);
  });
  it.each([[404,"not_found"],[500,"unavailable"],[429,"rate_limited"]] as const)("maps status %s safely", async (status, expected) => {
    const f=vi.fn<typeof fetch>().mockResolvedValueOnce(token()).mockResolvedValueOnce(new Response(null,{status}));
    const c=createDvsaClient(config,f);
    expect((await c.lookup("AB21CDE")).status).toBe(expected);
    if(status===429) { expect((await c.lookup("AB21CDE")).status).toBe("rate_limited"); expect(f).toHaveBeenCalledTimes(2); }
  });
  it("does not send secrets for missing or unexpected origins or invalid VRM", async () => {
    const f=vi.fn<typeof fetch>();
    expect((await createDvsaClient({},f).lookup("AB21CDE")).status).toBe("not_configured");
    expect((await createDvsaClient({...config,tokenUrl:"https://example.com/token"},f).lookup("AB21CDE")).status).toBe("not_configured");
    expect((await createDvsaClient(config,f).lookup("../x")).status).toBe("invalid_response");
    expect(f).not.toHaveBeenCalled();
  });
  it("handles token failures and network errors without surfacing upstream bodies", async () => {
    const bad=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({secret:"never return"},{status:400}));
    expect(await createDvsaClient(config,bad).lookup("AB21CDE")).toEqual({status:"auth_failed"});
    const down=vi.fn<typeof fetch>().mockRejectedValueOnce(new Error("private details"));
    expect(await createDvsaClient(config,down).lookup("AB21CDE")).toEqual({status:"unavailable"});
  });
});
