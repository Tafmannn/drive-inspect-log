/**
 * Create/Edit Job: combined DVLA + DVSA autofill on the real form (lookup MOCKED).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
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

const maps = vi.hoisted(() => ({ enabled: false, calculateRoute: vi.fn() }));
vi.mock("@/lib/mapsApi", async () => ({ ...await vi.importActual<typeof import("@/lib/mapsApi")>("@/lib/mapsApi"), calculateRoute: maps.calculateRoute }));
vi.mock("@/lib/featureFlags", () => ({
  isFeatureEnabled: () => Promise.resolve(maps.enabled),
  isFeatureEnabledSync: () => false,
  preloadFlags: () => {},
}));


const lookupVehicle = vi.fn();
vi.mock("@/lib/vehicleLookupApi", () => ({ lookupVehicle: (...a: unknown[]) => lookupVehicle(...a) }));

import { JobForm } from "@/pages/JobForm";
import { draftKey, loadDraft, saveDraft } from "@/lib/autosave";
import { JobCreatedWithFollowupError } from "@/lib/jobCreationError";

function renderForm(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/jobs" element={<div>Jobs list</div>} />
          <Route path="/jobs/new" element={<JobForm />} />
          <Route path="/jobs/:jobId/edit" element={<JobForm />} />
          <Route path="/jobs/:jobId" element={<div>Saved job details</div>} />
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
  createJob.mockReset();
  maps.enabled = false;
  maps.calculateRoute.mockReset();
});

describe("JobForm vehicle lookup autofill", () => {
  it("keeps the same inputs mounted across sections and exposes expired MOT in overview", async () => {
    lookupVehicle.mockResolvedValue({ ...both, motStatus: "Not valid", motExpiryDate: "2020-01-01", taxStatus: "Untaxed" });
    renderForm("/jobs/new");
    await check();
    await waitFor(() => expect(field("vehicle_model").value).toBe("Range Rover Evoque"));
    const original = field("vehicle_reg");
    fireEvent.click(screen.getByRole("button", { name: "Collection" }));
    expect(original).not.toBeVisible();
    const name = field("pickup_contact_name");
    fireEvent.change(name, { target: { value: "Collection contact" } });
    fireEvent.click(screen.getByRole("button", { name: "Delivery" }));
    fireEvent.change(field("delivery_contact_name"), { target: { value: "Delivery contact" } });
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    expect(screen.getByRole("region", { name: "Booking overview" })).toHaveTextContent("Collection contact");
    expect(screen.getByRole("region", { name: "Booking overview" })).toHaveTextContent("Do not drive");
    expect(screen.getByRole("region", { name: "Booking overview" })).toHaveTextContent("Trade plate movement");
    const data = new FormData(original.closest("form")!);
    expect(data.get("pickup_contact_name")).toBe("Collection contact");
    expect(data.get("delivery_contact_name")).toBe("Delivery contact");
    expect(data.get("vehicle_model")).toBe("Range Rover Evoque");
    fireEvent.click(screen.getByRole("button", { name: "Edit Booking & vehicle" }));
    expect(field("vehicle_reg")).toBe(original);
    expect(original).toBeVisible();
  });

  it("reveals the first incomplete section when submitting from overview", async () => {
    lookupVehicle.mockResolvedValue(both);
    renderForm("/jobs/new");
    await check();
    await waitFor(() => expect(field("vehicle_model").value).toBe("Range Rover Evoque"));
    fireEvent.click(screen.getByRole("checkbox"));
    const source = field("job_source") as HTMLSelectElement;
    fireEvent.change(source, { target: { value: source.options[1].value } });
    fireEvent.click(screen.getByRole("button", { name: "Next · Collection" }));
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    fireEvent.click(screen.getByRole("button", { name: "Review Collection" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Collection details" })).toBeVisible());
    expect(screen.getByText("Pickup contact name is required")).toBeVisible();
    expect(field("pickup_address_line1")).toBeVisible();
    expect(field("vehicle_reg").value).toBe("AB21 CDE");
  });

  it("requires all four phases, invalidates reviews after edits, and submits once", async () => {
    let finish!: (value: { id: string }) => void;
    createJob.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    lookupVehicle.mockResolvedValue(both);
    renderForm("/jobs/new");
    await check();
    await waitFor(() => expect(field("vehicle_model").value).toBe("Range Rover Evoque"));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(field("job_source"), { target: { value: "movex" } });
    expect(screen.queryByRole("button", { name: "Create Job" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Final review step" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next · Collection" }));
    expect(screen.getByText("1 of 4 sections reviewed")).toBeVisible();
    for (const side of ["pickup", "delivery"]) {
      for (const [key, value] of Object.entries({ contact_name: "Contact", contact_phone: "01130000000", address_line1: "1 Example Road", city: "Leeds", postcode: "LS1 1AA" })) {
        fireEvent.change(field(side + "_" + key), { target: { value } });
      }
      if (side === "pickup") fireEvent.change(field("job_date"), { target: { value: "2099-01-05" } });
      fireEvent.click(screen.getByRole("button", { name: side === "pickup" ? "Next · Delivery" : "Next · Price & driver" }));
    }
    expect(screen.getByText("3 of 4 sections reviewed")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    expect(screen.queryByRole("button", { name: "Create Job" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review Price & driver" }));
    fireEvent.click(screen.getByRole("button", { name: "Review booking" }));
    expect(screen.getByText("4 of 4 sections reviewed")).toBeVisible();
    expect(screen.getByRole("region", { name: "Final booking review" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Final review step" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Create Job" })).toBeDisabled();
    fireEvent.submit(field("vehicle_reg").closest("form")!);
    expect(createJob).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm/ }));
    expect(screen.getByRole("button", { name: "Create Job" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Edit Collection" }));
    fireEvent.change(field("pickup_postcode"), { target: { value: "invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Next · Delivery" }));
    expect(screen.getByText("Enter a valid UK postcode.")).toBeVisible();
    fireEvent.change(field("pickup_postcode"), { target: { value: "LS2 1AA" } });
    fireEvent.click(screen.getByRole("button", { name: "Next · Delivery" }));
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    expect(screen.getByRole("button", { name: "Review Price & driver" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Review Price & driver" }));
    fireEvent.click(screen.getByRole("button", { name: "Review booking" }));
    const submit = screen.getByRole("button", { name: "Create Job" });
    expect(submit).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /I confirm/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm/ }));
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(createJob).toHaveBeenCalledTimes(1);
    expect(createJob.mock.calls[0][0]).toMatchObject({ pickup_postcode: "LS2 1AA", job_date: "2099-01-05", oneOffJob: true, client_id: null, finalReviewConfirmed: true });
    await act(async () => { finish({ id: "new-job" }); });
  }, 20_000);

  it("keeps a draft on failure and navigates to the saved job after a partial success", async () => {
    createJob.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new JobCreatedWithFollowupError("saved-job", { message: "Pricing write failed" }));
    lookupVehicle.mockResolvedValue(both);
    renderForm("/jobs/new");
    await check();
    await waitFor(() => expect(field("vehicle_model").value).toBe("Range Rover Evoque"));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(field("job_source"), { target: { value: "movex" } });
    fireEvent.click(screen.getByRole("button", { name: "Next · Collection" }));
    for (const side of ["pickup", "delivery"]) {
      for (const [key, value] of Object.entries({ contact_name: "Contact", contact_phone: "01130000000", address_line1: "1 Example Road", city: "Leeds", postcode: "LS1 1AA" })) {
        fireEvent.change(field(side + "_" + key), { target: { value } });
      }
      if (side === "pickup") fireEvent.change(field("job_date"), { target: { value: "2099-01-05" } });
      fireEvent.click(screen.getByRole("button", { name: side === "pickup" ? "Next · Delivery" : "Next · Price & driver" }));
    }
    fireEvent.click(screen.getByRole("button", { name: "Review booking" }));
    await waitFor(() => expect(loadDraft<Record<string, unknown>>(draftKey("newJob", "create"))?.data.delivery_postcode).toBe("LS1 1AA"), { timeout: 2500 });
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create Job" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Create Job" })).toBeEnabled());
    expect(loadDraft(draftKey("newJob", "create"))?.data).toBeTruthy();
    expect(screen.getByText("4 of 4 sections reviewed")).toBeVisible();
    expect(createJob).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Create Job" }));
    expect(await screen.findByText("Saved job details")).toBeVisible();
    expect(loadDraft(draftKey("newJob", "create"))).toBeNull();
    expect(createJob).toHaveBeenCalledTimes(2);
  }, 20_000);

  it("saves incomplete data explicitly without creating a job", async () => {
    renderForm("/jobs/new");
    fireEvent.change(field("vehicle_reg"), { target: { value: "AB21 CDE" } });
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(await screen.findByText("Jobs list")).toBeVisible();
    expect(loadDraft<Record<string, unknown>>(draftKey("newJob", "create"))?.data.vehicle_reg).toBe("AB21 CDE");
    expect(createJob).not.toHaveBeenCalled();
  });

  it("restores a partial booking and its explicit one-off choice", async () => {
    saveDraft(draftKey("newJob", "create"), { vehicle_reg: "AB21 CDE", job_source: "movex", oneOffJob: true, pickup_contact_name: "Collection contact" });
    renderForm("/jobs/new");
    const restore = await screen.findByRole("button", { name: "Restore Draft" });
    fireEvent.click(restore);
    await waitFor(() => expect(field("vehicle_reg").value).toBe("AB21 CDE"));
    expect(field("pickup_contact_name").value).toBe("Collection contact");
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(screen.getByText("0 of 4 sections reviewed")).toBeVisible();
  });

  it("ignores a stale in-flight route after changing a postcode", async () => {
    maps.enabled = true;
    let resolveOld!: (value: unknown) => void;
    maps.calculateRoute.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
      .mockResolvedValue({ valid: true, distanceMiles: 25, etaMinutes: 45, distanceText: "25 mi" });
    renderForm("/jobs/new");
    fireEvent.click(screen.getByRole("button", { name: "Collection" }));
    fireEvent.change(field("pickup_postcode"), { target: { value: "LS1 1AA" } });
    fireEvent.click(screen.getByRole("button", { name: "Delivery" }));
    fireEvent.change(field("delivery_postcode"), { target: { value: "YO1 1AA" } });
    await waitFor(() => expect(maps.calculateRoute).toHaveBeenCalledTimes(1), { timeout: 2500 });
    fireEvent.change(field("delivery_postcode"), { target: { value: "WF1 1AA" } });
    fireEvent.click(screen.getByRole("button", { name: "Price & driver" }));
    await waitFor(() => expect(maps.calculateRoute).toHaveBeenCalledTimes(2), { timeout: 2500 });
    expect(await screen.findByText("25 mi")).toBeVisible();
    await act(async () => { resolveOld({ valid: true, distanceMiles: 999, etaMinutes: 999, distanceText: "999 mi" }); });
    expect(screen.queryByText("999 mi")).not.toBeInTheDocument();
    expect(screen.getByText("25 mi")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Delivery" }));
    fireEvent.change(field("delivery_postcode"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Price & driver" }));
    await waitFor(() => expect(screen.queryByText("25 mi")).not.toBeInTheDocument());
  });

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
