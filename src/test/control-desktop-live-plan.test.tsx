/** What the desktop Command Center reads for today: the plan, its spoken answers, how far each driver is, and one job's details. */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({ route: vi.fn(), maps: true }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/lib/mapsApi", () => ({ calculateRoute: (...a: unknown[]) => h.route(...a) }));
vi.mock("@/hooks/useFeatureFlag", () => ({ useFeatureFlag: () => ({ enabled: h.maps, loading: false }) }));

import { Command, CommandList } from "@/components/ui/command";
import { ukToday } from "@/lib/collectionDate";
import { _resetPricingDefaultsCache } from "@/lib/pricingDefaults";
import { PlanAnswers } from "@/features/control/desktop/PlanAnswers";
import { useJobGlance } from "@/features/control/desktop/jobs/useJobGlance";
import { useDayPlan, useNow } from "@/features/control/desktop/useDayPlan";
import { useDriverFits } from "@/features/control/desktop/useDriverFits";
import { db } from "./helpers/deskDb";

const TODAY = ukToday(new Date());
const NOW = new Date().toISOString();
const job = (id: string, over = {}) => ({
  id, external_job_number: `AX-${id}`, vehicle_reg: `REG ${id}`, vehicle_make: "Ford", vehicle_model: null, status: "ready_for_pickup", driver_id: null, driver_name: null, driver_profiles: null, is_hidden: false,
  pickup_city: "Derby", pickup_postcode: "DE1 1AA", delivery_city: "Leeds", delivery_postcode: "LS1 1AA", job_date: TODAY, pickup_time_from: null, pickup_time_to: null, delivery_time_from: null, delivery_time_to: "17:00", promise_by_time: null,
  route_eta_minutes: 90, route_distance_miles: 75, completed_at: null, updated_at: NOW, current_run_id: "run2", client_id: null, priority: null, ...over,
});
const driver = (id: string, over = {}) => ({ id, user_id: `u-${id}`, full_name: `${id} Reed`, display_name: null, phone: null, is_active: true, trade_plate_number: null, licence_expiry: null, home_postcode: `${id} 1AA`, max_daily_distance: null, archived_at: null, ...over });
const seen = (type: string, over = {}) => ({ job_id: "1", type, run_id: "run2", inspected_at: null, created_at: "2026-01-02T09:00:00Z", archived_at: null, driver_signature_url: null, customer_signature_url: null, ...over });
const wrapper = () => { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>; };

beforeEach(() => { db.reset(); _resetPricingDefaultsCache(); h.maps = true; h.route.mockReset().mockImplementation(async (start: string) => ({ valid: true, distanceMiles: start.startsWith("Near") ? 4 : 60, etaMinutes: start.startsWith("Near") ? 10 : 80 })); });

describe("today's plan", () => {
  it("puts today's jobs and drivers together, and knows who can't work", async () => {
    db.tables = { jobs: [job("1"), job("2", { driver_id: "Near", status: "in_transit" })], driver_profiles: [driver("Near"), driver("Far")], driver_onboarding: [{ linked_user_id: "u-Far", status: "rejected" }] };
    const { result } = renderHook(() => useDayPlan(), { wrapper: wrapper() });
    await waitFor(() => { expect(result.current.plan).not.toBeNull(); expect(result.current.driversChecked).toBe(true); });
    expect(result.current.plan!.jobs.map((j) => [j.id, j.stage]).sort((a, b) => a[0].localeCompare(b[0]))).toEqual([["1", "unassigned"], ["2", "road"]]);
    expect(result.current.plan!.drivers.map((d) => [d.id, d.blockedReason])).toEqual([["Near", null], ["Far", "Onboarding rejected"]]);
    expect(result.current.failing).toBe(false);
  });
  it("uses only this run's inspection times", async () => {
    db.tables = { jobs: [job("1", { status: "in_transit", driver_id: "Near" })], inspections: [seen("pickup", { run_id: "run1", inspected_at: "2026-01-01T08:00:00Z" }), seen("pickup")] };
    const { result } = renderHook(() => useDayPlan(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    expect(result.current.plan!.jobs[0].collectedAt).toBe("2026-01-02T09:00:00Z");
  });
  it.each(["jobs", "inspections"])("has no plan, rather than an empty day, when %s didn't load", async (table) => {
    db.tables = { jobs: [job("1")] }; db.fail.add(table);
    const { result } = renderHook(() => useDayPlan(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect([result.current.plan, result.current.failing]).toEqual([null, true]);
  });
  it("doesn't call drivers checked when their onboarding couldn't be read", async () => {
    db.tables = { jobs: [job("1")], driver_profiles: [driver("Near")] }; db.fail.add("driver_onboarding");
    const { result } = renderHook(() => useDayPlan(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.driversFailed).toBe(true));
    expect(result.current.driversChecked).toBe(false);
    db.fail.clear();
    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(result.current.driversChecked).toBe(true));
  });
  it("keeps the clock moving", () => {
    vi.useFakeTimers();
    try {
      const { result, unmount } = renderHook(() => useNow(1000));
      const first = result.current.getTime();
      act(() => { vi.advanceTimersByTime(2000); });
      expect(result.current.getTime()).toBeGreaterThan(first);
      unmount();
    } finally { vi.useRealTimers(); }
  });
});

describe("answers in the search box", () => {
  // The list measures itself, which jsdom cannot do.
  beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); Element.prototype.scrollIntoView ??= () => undefined; });
  afterEach(() => { vi.unstubAllGlobals(); });
  const ask = (query: string, go = vi.fn()) => { const Wrap = wrapper(); render(<Wrap><Command shouldFilter={false}><CommandList><PlanAnswers query={query} go={go} /></CommandList></Command></Wrap>); return go; };
  it("offers examples before anything is typed", async () => {
    ask("");
    expect(await screen.findByText(/You can ask: Unassigned, Who is free/)).toBeInTheDocument();
  });
  it("lists the jobs it means, says how many more there are, and opens one", async () => {
    db.tables = { jobs: Array.from({ length: 10 }, (_, i) => job(`${i}`, i ? {} : { pickup_time_from: "09:15" })) };
    const go = ask("unassigned");
    expect(await screen.findByText(/Showing 8 of 10\./)).toBeInTheDocument();
    expect(screen.getByText(/09:15/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("REG 0"));
    expect(go).toHaveBeenCalledWith(expect.stringMatching(/^\/jobs\/0/));
  });
  it("says where each moving or finished job has got to", async () => {
    db.tables = {
      driver_profiles: [driver("Near")],
      jobs: [job("1", { status: "in_transit", driver_id: "Near", driver_name: "Near Reed" }), job("2", { status: "pickup_in_progress", driver_id: "Near", driver_name: "Near Reed" })],
      inspections: [seen("pickup", { inspected_at: NOW })],
    };
    ask("on the road");
    expect(await screen.findByText("REG 1")).toBeInTheDocument();
    expect(screen.getByText(/^Near Reed, Due about|^Near Reed, On the road/)).toBeInTheDocument();
    expect(screen.getByText(/Collecting now$/)).toBeInTheDocument();
  });
  it("lists free drivers, and stays out of the way of any other search", async () => {
    db.tables = { jobs: [], driver_profiles: [driver("Near")] };
    const go = ask("who is free");
    fireEvent.click(await screen.findByText("Near Reed"));
    expect(go).toHaveBeenCalledWith("/control/drivers");
    ask("zzqq");
    await waitFor(() => expect(document.querySelectorAll("[data-plan-answer]")).toHaveLength(1));
  });
});

describe("how far each driver would travel", () => {
  const fits = async (checked = true, failed = false) => {
    db.tables = { jobs: [job("1", { pickup_time_from: "23:30" })], driver_profiles: [driver("Far"), driver("Near"), driver("Shut", { licence_expiry: "2020-01-01" })] };
    const hook = renderHook(() => { const day = useDayPlan(); return { day, fits: useDriverFits(day.plan, day.plan?.jobs[0] ?? null, checked && day.driversChecked, failed) }; }, { wrapper: wrapper() });
    await waitFor(() => { expect(hook.result.current.day.plan).not.toBeNull(); expect(hook.result.current.day.driversChecked).toBe(true); });
    return hook.result;
  };
  it("ranks by real distance and looks nobody up who can't work", async () => {
    const result = await fits();
    await waitFor(() => expect(h.route).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.fits.loading).toBe(false));
    expect(h.route.mock.calls.map((c) => c[0])).toEqual(["Far 1AA", "Near 1AA"]);
    expect(result.current.fits.ranked[0].driver.id).toBe("Near");
  });
  it("leaves a distance unknown, never zero, when a lookup fails", async () => {
    h.route.mockImplementation(async (start: string) => { if (start.startsWith("Near")) throw new Error("offline"); return { valid: false, distanceMiles: 0, etaMinutes: 0 }; });
    const result = await fits();
    await waitFor(() => expect(h.route).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.fits.loading).toBe(false));
    expect(JSON.stringify(result.current.fits.ranked)).not.toMatch(/"(miles|toPickupMiles)":0\b/);
  });
  it("looks nothing up while maps are switched off, and says so", async () => {
    h.maps = false;
    const result = await fits();
    expect(result.current.fits.mapsOff).toBe(true);
    expect(h.route).not.toHaveBeenCalled();
  });
  it("suggests nobody until drivers have been checked", async () => {
    const result = await fits(false);
    expect(result.current.fits).toMatchObject({ ranked: [], best: null, loading: true, driversFailed: false });
    expect(h.route).not.toHaveBeenCalled();
  });
  it("says so when drivers couldn't be read", async () => {
    expect((await fits(false, true)).current.fits).toMatchObject({ best: null, loading: false, driversFailed: true });
  });
});

describe("one job's details", () => {
  const glance = (id: string | null = "1") => renderHook(() => useJobGlance(id), { wrapper: wrapper() }).result;
  it("reads this run's times and signatures, and its price", async () => {
    db.tables = {
      jobs: [job("1", { route_distance_miles: 100 })], job_pricing: [{ job_id: "1", total_price: "180.50", rate_per_mile: "1.80" }],
      inspections: [seen("pickup", { inspected_at: "2026-01-02T08:00:00Z" }), seen("delivery", { run_id: "run1", customer_signature_url: "old" }), seen("delivery", { driver_signature_url: "x" })],
    };
    const result = glance();
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toMatchObject({ collectedAt: "2026-01-02T08:00:00Z", deliveredAt: "2026-01-02T09:00:00Z", routeMiles: 100, price: 180.5, signed: { driver: true, customer: false } });
    expect(result.current.data!.guide).toBeGreaterThan(0);
  });
  it("treats a price of zero, and an unknown distance, as not known", async () => {
    db.tables = { jobs: [job("1", { route_distance_miles: null, client_id: "c1", priority: "Urgent" })], job_pricing: [{ job_id: "1", total_price: 0, rate_per_mile: null }] };
    const result = glance();
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toMatchObject({ price: null, guide: null, signed: null, collectedAt: null, deliveredAt: null });
  });
  it.each([["jobs", "offline"], ["inspections", "offline"], ["job_pricing", "offline"]])("fails, rather than guessing, when %s didn't load", async (table, message) => {
    db.tables = { jobs: [job("1")] }; db.fail.add(table);
    const result = glance();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as unknown as { message: string }).message).toBe(message);
  });
  it("says when the job has gone, and asks for nothing without one", async () => {
    const gone = glance();
    await waitFor(() => expect(gone.current.error?.message).toBe("This job is no longer available."));
    expect(glance(null).current.fetchStatus).toBe("idle");
  });
});
