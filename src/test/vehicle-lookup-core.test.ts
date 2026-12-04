/**
 * Combined DVLA + DVSA lookup (supabase/functions/_shared/vehicleLookupCore.ts):
 * independent failure, concurrency, de-duplication and short result reuse. MOCKED providers.
 */
import { describe, expect, it, vi } from "vitest";
import { createVehicleLookup, RESULT_TTL_MS } from "../../supabase/functions/_shared/vehicleLookupCore";
import type { DvlaResult } from "../../supabase/functions/_shared/dvlaVes";
import type { MotHistory } from "../../supabase/functions/_shared/dvsaMot";

const dvlaOk: DvlaResult = { success: true, dvlaStatus: "available", registration: "AB21CDE", make: "FORD", taxStatus: "Taxed", checkedAt: "t" };
const dvsaOk: MotHistory = { status: "available", registration: "AB21CDE", make: "FORD", model: "FOCUS", tests: [] };
const dvlaDown: DvlaResult = { success: false, dvlaStatus: "unavailable", error: "DVLA_UNAVAILABLE" };

function setup(dvla: (registration: string) => Promise<DvlaResult>, dvsa: (registration: string) => Promise<MotHistory>) {
  let clock = 1_000;
  const providers = { dvla: vi.fn(dvla), dvsa: vi.fn(dvsa) };
  return { lookup: createVehicleLookup(providers, () => clock), providers, tick: (ms: number) => { clock += ms; } };
}

describe("combined vehicle lookup", () => {
  it("returns DVLA fields with additive DVSA history", async () => {
    const { lookup } = setup(async () => dvlaOk, async () => dvsaOk);
    expect(await lookup.lookup("AB21CDE")).toEqual({ ...dvlaOk, motHistory: dvsaOk });
  });
  it("keeps DVLA when DVSA fails", async () => {
    const { lookup } = setup(async () => dvlaOk, async () => ({ status: "unavailable" }));
    expect(await lookup.lookup("AB21CDE")).toMatchObject({ success: true, taxStatus: "Taxed", motHistory: { status: "unavailable" } });
  });
  it("keeps DVSA (model) when DVLA fails, without DVLA fields", async () => {
    const { lookup } = setup(async () => dvlaDown, async () => dvsaOk);
    const r = await lookup.lookup("AB21CDE");
    expect(r).toMatchObject({ success: false, error: "DVLA_UNAVAILABLE", registration: "AB21CDE", motHistory: { model: "FOCUS" } });
    expect(r).not.toHaveProperty("taxStatus");
  });
  it("reports both failing, including providers that throw", async () => {
    const { lookup } = setup(() => Promise.reject(new Error("boom")), () => Promise.reject(new Error("boom")));
    expect(await lookup.lookup("AB21CDE")).toEqual({ success: false, dvlaStatus: "unavailable", error: "DVLA_UNAVAILABLE", registration: "AB21CDE", motHistory: { status: "unavailable" } });
  });
  it("calls both providers concurrently", async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const { lookup } = setup(async () => { order.push("dvla-start"); await gate; return dvlaOk; }, async () => { order.push("dvsa-start"); return dvsaOk; });
    const p = lookup.lookup("AB21CDE");
    await Promise.resolve();
    expect(order).toEqual(["dvla-start", "dvsa-start"]);
    release(); await p;
  });
  it("shares one upstream call between concurrent identical requests and reuses it briefly", async () => {
    const { lookup, providers, tick } = setup(async () => dvlaOk, async () => dvsaOk);
    await Promise.all([lookup.lookup("AB21CDE"), lookup.lookup("AB21CDE"), lookup.lookup("AB21CDE")]);
    expect(providers.dvla).toHaveBeenCalledTimes(1);
    tick(RESULT_TTL_MS - 1); await lookup.lookup("AB21CDE");
    expect(providers.dvla).toHaveBeenCalledTimes(1);
    tick(2); await lookup.lookup("AB21CDE");
    expect(providers.dvla).toHaveBeenCalledTimes(2);
  });
  it("never reuses a transient failure", async () => {
    const { lookup, providers } = setup(async () => dvlaDown, async () => dvsaOk);
    await lookup.lookup("AB21CDE"); await lookup.lookup("AB21CDE");
    expect(providers.dvla).toHaveBeenCalledTimes(2);
  });
  it("keeps different registrations apart", async () => {
    const { lookup, providers } = setup(async () => dvlaOk, async () => dvsaOk);
    await Promise.all([lookup.lookup("AB21CDE"), lookup.lookup("ZZ99ZZZ")]);
    expect(providers.dvla.mock.calls.map(c => c[0])).toEqual(["AB21CDE", "ZZ99ZZZ"]);
  });
});
