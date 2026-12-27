import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { refreshPlan } from "./refreshPlan";
import { payRpc, type JobCost } from "./workspaceApi";

vi.mock("./workspaceApi", () => ({ payRpc: vi.fn() }));
const job:JobCost = {
  id:"job-1",run_id:"run-1",job_date:"2026-12-01",reference:"AX1",vehicle_reg:"A1",
  status:"assigned",driver_profile_id:"driver",planned_miles:"100",planned_source:"operational_route_only",
  odometer_miles:null,segment_count:0,segments:[],direct_earnings:[],logged_expenses:[]
};
const saved={...job,planned_miles:"102",planned_source:"locked_segments"};
const key=["driver-pay","org","jobs","2026-12-01","2026-12-26"];
describe("after saving a financial plan",()=>{
  it("refreshes just the edited job in a list of 400 and keeps tenants separate",async()=>{
    const client=new QueryClient();
    const rows=[job,...Array.from({length:399},(_,i)=>({...job,id:"another"+i}))];
    client.setQueryData(key,rows);
    const other=["driver-pay","other","jobs"];
    client.setQueryData(other,rows);
    const list=vi.fn(async()=>rows);
    const observer=new QueryObserver(client,{queryKey:key,queryFn:list,staleTime:Infinity});
    const unsubscribe=observer.subscribe(()=>{});
    vi.mocked(payRpc).mockResolvedValueOnce(saved);
    const fallback=vi.fn();
    await refreshPlan(client,"org",job,fallback);
    expect(payRpc).toHaveBeenCalledWith("driver_pay_workspace_job",{p_org_id:"org",p_job_id:"job-1",p_run_id:"run-1"});
    expect(client.getQueryData(key)).toEqual([saved,...rows.slice(1)]);
    expect(client.getQueryData(other)).toEqual(rows);
    expect(fallback).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    unsubscribe();
    client.clear();
  });
  it.each([null,{...saved,run_id:"reopened"},{...saved,job_date:"2027-01-01"},{...saved,id:"different"}])("falls back on a missing or changed run %j",async value=>{
    vi.mocked(payRpc).mockResolvedValueOnce(value);
    const fallback=vi.fn();
    await refreshPlan(new QueryClient(),"org",job,fallback);
    expect(fallback).toHaveBeenCalledOnce();
  });
  it("falls back to the dated query if the database is on the previous release",async()=>{
    vi.mocked(payRpc).mockRejectedValueOnce(new Error("RPC unavailable"));
    const fallback=vi.fn();
    await refreshPlan(new QueryClient(),"org",job,fallback);
    expect(fallback).toHaveBeenCalledOnce();
  });
});
