/**
 * Create/Edit Job: combined DVLA + DVSA autofill on the real form (lookup MOCKED).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Radix Checkbox measures itself; jsdom has no ResizeObserver.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// A chainable, awaitable stand-in for any supabase query: every builder
// method returns itself; awaiting it yields an empty result.
function emptyQuery(): unknown {
  const result = { data: [], error: null, count: 0 };
  const q: Record<string, unknown> = {};
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(_t, prop) {
      if (prop === "then") return (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
      return () => proxy;
    },
  };
  const proxy = new Proxy(q, handler);
  return proxy;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => emptyQuery(),
    rpc: () => Promise.resolve({ data: null, error: null }),
    functions: { invoke: () => Promise.resolve({ data: null, error: null }) },
  },
}));

vi.mock("@/context/AuthContext", async () => {
  const actual = await vi.importActual<typeof import("@/context/AuthContext")>("@/context/AuthContext");
  return { ...actual, useAuth: () => ({ isAdmin: true, isSuperAdmin: false, user: { id: "u1", roles: ["ADMIN"] } }) };
});

const createJob = vi.fn();
const mockUseJob = vi.fn();
vi.mock("@/hooks/useJobs", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useJobs")>("@/hooks/useJobs");
  return {
    ...actual,
    useJob: () => mockUseJob(),
    useCreateJob: () => ({ mutateAsync: createJob, isPending: false }),
    useUpdateJob: () => ({ mutateAsync: vi.fn(), isPending: false }),
  };
});

vi.mock("@/hooks/useClients", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useClients")>("@/hooks/useClients");
  return { ...actual, useClients: () => ({ data: [] }) };
});

vi.mock("@/lib/featureFlags", () => ({
  isFeatureEnabled: () => Promise.resolve(false),
  isFeatureEnabledSync: () => false,
  preloadFlags: () => {},
}));


const lookupVehicle = vi.fn();
vi.mock("@/lib/vehicleLookupApi", () => ({ lookupVehicle: (...a: unknown[]) => lookupVehicle(...a) }));

import { JobForm } from "@/pages/JobForm";
import { draftKey, loadDraft } from "@/lib/autosave";

function renderForm(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/jobs/new" element={<JobForm />} />
          <Route path="/jobs/:jobId/edit" element={<JobForm />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// Synthetic fixture shaped like the documented provider payloads (MOCKED, not live).
const history = { status: "available", registration: "AB21CDE", checkedAt: "2026-12-04T10:00:00Z", make: "LAND ROVER", model: "RANGE ROVER EVOQUE", colour: "White", fuelType: "Diesel", tests: [] };
const both = { success: true, dvlaStatus: "available", registration: "AB21CDE", make: "LAND ROVER", colour: "WHITE", year: "2016", checkedAt: new Date().toISOString(), motHistory: history };
const dvsaOnly = { success: false, dvlaStatus: "unavailable", registration: "AB21CDE", error: "DVLA is not responding.", motHistory: history };

const field = (name: string) => document.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLSelectElement;
async function check(reg = "AB21 CDE") {
  fireEvent.change(screen.getByLabelText("Registration *"), { target: { value: reg } });
  fireEvent.click(screen.getByRole("button", { name: "Check vehicle" }));
  await waitFor(() => expect(lookupVehicle).toHaveBeenCalled());
}

beforeEach(() => {
  mockUseJob.mockReturnValue({ data: undefined, isLoading: false });
  localStorage.clear();
  lookupVehicle.mockReset();
});

describe("JobForm vehicle lookup autofill", () => {
  it("fills make (DVLA) and model (DVSA) from the catalogue", async () => {
    lookupVehicle.mockResolvedValue(both);
    renderForm("/jobs/new");
    await check();
    await waitFor(() => expect(field("vehicle_model").value).toBe("Range Rover Evoque"));
    expect(field("vehicle_make").value).toBe("Land Rover");
    expect(field("vehicle_colour").value).toBe("White");
    expect(field("vehicle_year").value).toBe("2016");
  });

  it("collapses complete identity without unmounting fields or losing submitted values", async () => {
    lookupVehicle.mockResolvedValue(both);
    renderForm("/jobs/new");
    await check();
    const edit = await screen.findByRole("button", { name: "Edit vehicle details" });
    const colour = field("vehicle_colour");
    expect(colour).not.toBeVisible();
    expect(new FormData(colour.closest("form")!).get("vehicle_model")).toBe("Range Rover Evoque");
    expect(new FormData(colour.closest("form")!).get("vehicle_colour")).toBe("White");
    fireEvent.click(edit);
    expect(colour).toBeVisible();
    fireEvent.change(colour, { target: { value: "Fuji White" } });
    expect(colour).toBeVisible();
    expect(screen.getByText(/Vehicle details edited/)).toBeTruthy();
    expect(new FormData(colour.closest("form")!).get("vehicle_colour")).toBe("Fuji White");
    fireEvent.change(screen.getByLabelText("Registration *"), { target: { value: "ZZ99 ZZZ" } });
    expect(colour).toBeVisible();
    expect(colour.value).toBe("Fuji White");
  });

  it("fills the model even when DVLA fails", async () => {
    lookupVehicle.mockResolvedValue(dvsaOnly);
    renderForm("/jobs/new");
    await check();
    await waitFor(() => expect(field("vehicle_model").value).toBe("Range Rover Evoque"));
    expect(field("vehicle_make").value).toBe("Land Rover");
    expect(screen.getAllByText("Unverified")).toHaveLength(2);
  });

  it("saves the looked-up make and model into the new-job draft", async () => {
    lookupVehicle.mockResolvedValue(dvsaOnly);
    renderForm("/jobs/new");
    await check();
    await waitFor(() => expect(field("vehicle_model").value).toBe("Range Rover Evoque"));
    await waitFor(() => {
      const draft = loadDraft<Record<string, unknown>>(draftKey("newJob", "create"))?.data;
      expect(draft).toMatchObject({ vehicleMake: "Land Rover", vehicleModel: "Range Rover Evoque" });
    }, { timeout: 3000 });
  });

  it("keeps a manually entered colour and replaces it only on request", async () => {
    lookupVehicle.mockResolvedValue(both);
    renderForm("/jobs/new");
    fireEvent.change(field("vehicle_colour"), { target: { value: "Fuji White" } });
    await check();
    const replace = await screen.findByRole("button", { name: "Use lookup details" });
    expect(field("vehicle_colour").value).toBe("Fuji White");
    fireEvent.click(replace);
    expect(field("vehicle_colour").value).toBe("White");
  });

  it("does not overwrite a saved make/model when editing a job", async () => {
    mockUseJob.mockReturnValue({ data: { id: "job-1", vehicle_reg: "AB21 CDE", vehicle_make: "BMW", vehicle_model: "X5", client_id: null, job_source: "revilo", vehicle_type: null }, isLoading: false });
    lookupVehicle.mockResolvedValue(both);
    renderForm("/jobs/job-1/edit");
    await check();
    await screen.findByRole("button", { name: "Use lookup details" });
    expect(field("vehicle_make").value).toBe("BMW");
    expect(field("vehicle_model").value).toBe("X5");
  });

  it("clears lookup-filled identity when the registration changes, but keeps manual entries", async () => {
    lookupVehicle.mockResolvedValue(both);
    renderForm("/jobs/new");
    fireEvent.change(field("vehicle_year"), { target: { value: "2015" } });
    await check();
    await waitFor(() => expect(field("vehicle_model").value).toBe("Range Rover Evoque"));
    fireEvent.change(screen.getByLabelText("Registration *"), { target: { value: "ZZ99 ZZZ" } });
    await waitFor(() => expect(field("vehicle_make").value).toBe(""));
    expect(field("vehicle_colour").value).toBe("");
    expect(field("vehicle_year").value).toBe("2015");
    expect(screen.queryByText("Range Rover Evoque")).toBeNull();
  });
});
