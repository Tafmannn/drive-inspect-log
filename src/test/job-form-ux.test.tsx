import { BookingConflict } from "@/lib/bookingConflict";
/**
 * Job booking UX refinements: keyboard behaviour, accessible errors, data
 * normalisation, edit-mode saving, unsaved-edit guard and draft restore.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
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
const updateJob = vi.fn();
const mockUseJob = vi.fn();
vi.mock("@/hooks/useJobs", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useJobs")>("@/hooks/useJobs");
  return {
    ...actual,
    useJob: () => mockUseJob(),
    useCreateJob: () => ({ mutateAsync: createJob, isPending: false }),
    useUpdateJob: () => ({ mutateAsync: updateJob, isPending: false }),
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
import { draftKey, saveDraft } from "@/lib/autosave";
import { validateBooking, normalizeUkPostcode, isPlausiblePhone } from "@/features/jobs/bookingValidation";

function renderForm(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/jobs/job-1", path]} initialIndex={1}>
        <Routes>
          <Route path="/jobs/new" element={<JobForm />} />
          <Route path="/jobs/:jobId/edit" element={<JobForm />} />
          <Route path="/jobs/:jobId" element={<div>Saved job details</div>} />
          <Route path="/jobs" element={<div>Job list</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const field = (name: string) => document.querySelector(`[name="${name}"]`) as HTMLInputElement;

const savedJob = {
  id: "job-1", updated_at: "2026-11-01T09:00:00Z", org_id: "org-1", job_source: "movex", vehicle_reg: "AB12 CDE", vehicle_make: "BMW", vehicle_model: "X5", vehicle_colour: "Black",
  pickup_contact_name: "Pat", pickup_contact_phone: "01130000000", pickup_address_line1: "1 Example Road", pickup_city: "Leeds", pickup_postcode: "LS1 1AA",
  delivery_contact_name: "Sam", delivery_contact_phone: "01130000001", delivery_address_line1: "2 Example Road", delivery_city: "York", delivery_postcode: "YO1 1AA",
  client_id: null, driver_id: null,
};

beforeEach(() => {
  mockUseJob.mockReturnValue({ data: undefined, isLoading: false });
  localStorage.clear();
  lookupVehicle.mockReset();
  createJob.mockReset();
  updateJob.mockReset();
  maps.enabled = false;
});

describe("booking validation helpers", () => {
  it("normalises UK postcodes and leaves anything else alone", () => {
    expect(normalizeUkPostcode(" ls11aa ")).toBe("LS1 1AA");
    expect(normalizeUkPostcode("sw1a  1aa")).toBe("SW1A 1AA");
    expect(normalizeUkPostcode("not a postcode")).toBe("not a postcode");
  });

  it("accepts real phone numbers and rejects fragments", () => {
    expect(isPlausiblePhone("07700 900123")).toBe(true);
    expect(isPlausiblePhone("+44 (0)113 000 0000")).toBe(true);
    expect(isPlausiblePhone("0770")).toBe(false);
    expect(isPlausiblePhone("call reception")).toBe(false);
  });

  it("checks phone numbers on new bookings only, and year ranges always", () => {
    const values = { pickup_contact_phone: "123", vehicle_year: "20" };
    const created = validateBooking(values, { isEdit: false, clientSelected: true, oneOff: false });
    expect(created.pickup_contact_phone).toMatch(/at least 10 digits/);
    expect(created.vehicle_year).toMatch(/four-digit year/);
    const edited = validateBooking(values, { isEdit: true, clientSelected: false, oneOff: false });
    expect(edited.pickup_contact_phone).toBeUndefined();
    expect(validateBooking({ vehicle_year: "2019" }, { isEdit: true, clientSelected: false, oneOff: false }).vehicle_year).toBeUndefined();
  });
});

describe("JobForm UX", () => {
  it("labels every field and ties errors to the field that has them", async () => {
    renderForm("/jobs/new");
    expect(screen.getByLabelText("Colour *")).toBe(field("vehicle_colour"));
    fireEvent.click(screen.getByRole("button", { name: /Next · Collection/ }));
    await screen.findByText("Colour is required");
    const colour = field("vehicle_colour");
    expect(colour).toHaveAttribute("aria-invalid", "true");
    expect(colour).toHaveAccessibleDescription("Colour is required");
    fireEvent.click(screen.getByRole("button", { name: "Collection" }));
    const collection = within(screen.getByRole("region", { name: "Collection details" }));
    expect(collection.getByLabelText("Postcode *")).toBe(field("pickup_postcode"));
    expect(collection.getByLabelText("Phone *")).toBe(field("pickup_contact_phone"));
  });

  it("Enter in the registration runs the vehicle check instead of moving on", async () => {
    lookupVehicle.mockResolvedValue({ success: false, error: "No match" });
    renderForm("/jobs/new");
    const reg = screen.getByLabelText("Registration *");
    fireEvent.change(reg, { target: { value: "AB21 CDE" } });
    fireEvent.keyDown(reg, { key: "Enter" });
    await waitFor(() => expect(lookupVehicle).toHaveBeenCalledWith("AB21 CDE"));
    expect(screen.queryByText("Colour is required")).not.toBeInTheDocument();
  });

  it("an edit skips straight to the final review from any section, then saves normalised postcodes once confirmed", async () => {
    mockUseJob.mockReturnValue({ data: savedJob, isLoading: false });
    updateJob.mockResolvedValue(savedJob);
    renderForm("/jobs/job-1/edit");
    fireEvent.click(screen.getByRole("button", { name: "Collection" }));
    fireEvent.change(field("pickup_postcode"), { target: { value: "ls2 1aa" } });
    // The workspace nav also has a "Final review" tab; the primary action is the last one.
    await screen.findAllByRole("button", { name: /Final review/ });
    fireEvent.click(screen.getAllByRole("button", { name: /Final review/ }).at(-1)!);
    await screen.findByRole("region", { name: "Final booking review" });
    const update = screen.getByRole("button", { name: "Update Job" });
    expect(update).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(update);
    await waitFor(() => expect(updateJob).toHaveBeenCalledTimes(1));
    expect(updateJob.mock.calls[0][0].input).toMatchObject({ pickup_postcode: "LS2 1AA", vehicle_reg: "AB12 CDE" });
    expect(await screen.findByText("Saved job details")).toBeVisible();
  });

  it("keeps edits after a version conflict and requires review of a fresh booking", async () => {
    const refetch = vi.fn(async () => ({ data: { ...savedJob, updated_at: "2026-11-02T12:00:00Z" } }));
    mockUseJob.mockReturnValue({ data: savedJob, isLoading: false, refetch });
    updateJob.mockRejectedValueOnce(new BookingConflict());
    renderForm("/jobs/job-1/edit");
    fireEvent.click(screen.getByRole("button", { name: "Collection" }));
    fireEvent.change(field("pickup_postcode"), { target: { value: "LS2 1AA" } });
    fireEvent.click(screen.getAllByRole("button", { name: /Final review/ }).at(-1)!);
    await screen.findByRole("region", { name: "Final booking review" });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Update Job" }));
    fireEvent.click(await screen.findByText("Keep my edits"));
    expect(updateJob.mock.calls[0][0].expectedUpdatedAt).toBe(savedJob.updated_at);
    expect(field("pickup_postcode")).toHaveValue("LS2 1AA");
    fireEvent.click(screen.getByText("Review conflict"));
    fireEvent.click(screen.getByText("Discard edits and reload"));
    await waitFor(() => expect(screen.queryByText("Review conflict")).toBeNull());
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(updateJob).toHaveBeenCalledTimes(1);
  });

  it("warns before leaving an edited job, and leaves straight away when nothing changed", async () => {
    mockUseJob.mockReturnValue({ data: savedJob, isLoading: false });
    const view = renderForm("/jobs/job-1/edit");
    fireEvent.change(field("vehicle_colour"), { target: { value: "Blue" } });
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(await screen.findByText("Discard unsaved changes?")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(field("vehicle_colour").value).toBe("Blue");
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(await screen.findByText("Saved job details")).toBeVisible();
    view.unmount();

    renderForm("/jobs/job-1/edit");
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(await screen.findByText("Saved job details")).toBeVisible();
  });

  it("restores the company names from a draft", async () => {
    saveDraft(draftKey("newJob", "create"), { vehicle_reg: "AB21 CDE", pickup_company: "Acme Motors", delivery_company: "Beta Cars" });
    renderForm("/jobs/new");
    fireEvent.click(await screen.findByRole("button", { name: "Restore Draft" }));
    await waitFor(() => expect(field("pickup_company").value).toBe("Acme Motors"));
    expect(field("delivery_company").value).toBe("Beta Cars");
  });

  it("overview shows values as they will be saved", async () => {
    renderForm("/jobs/new");
    fireEvent.change(field("vehicle_reg"), { target: { value: "ab21 cde" } });
    fireEvent.click(screen.getByRole("button", { name: "Collection" }));
    fireEvent.change(field("pickup_postcode"), { target: { value: "ll615uj" } });
    fireEvent.click(screen.getByRole("button", { name: "Price & driver" }));
    fireEvent.change(document.getElementById("job-total-price")!, { target: { value: "12500.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    const overview = screen.getByRole("region", { name: "Booking overview" });
    expect(overview).toHaveTextContent("AB21 CDE");
    expect(overview).toHaveTextContent("LL61 5UJ");
    expect(overview).toHaveTextContent("Job price £12,500.50");
  });

  describe("collection time", () => {
    const goToReview = async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Final review/ }).at(-1)!);
      return screen.findByRole("region", { name: "Final booking review" });
    };
    const confirmAndSave = async () => {
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Update Job" }));
      await waitFor(() => expect(updateJob).toHaveBeenCalledTimes(1));
      return updateJob.mock.calls[0][0].input;
    };
    const edit = (over: object) => {
      mockUseJob.mockReturnValue({ data: { ...savedJob, job_date: "2026-11-20", ...over }, isLoading: false });
      updateJob.mockResolvedValue(savedJob);
      renderForm("/jobs/job-1/edit");
      fireEvent.click(screen.getByRole("button", { name: "Collection" }));
      return screen.getByLabelText("Collection time") as HTMLInputElement;
    };

    it("saves the time, and shows it in the final review first", async () => {
      fireEvent.change(edit({}), { target: { value: "14:30" } });
      expect(await goToReview()).toHaveTextContent("Collection time14:30");
      expect(await confirmAndSave()).toMatchObject({ job_date: "2026-11-20", pickup_time_from: "14:30" });
    });

    it("loads a saved time and can clear it", async () => {
      const time = edit({ pickup_time_from: "09:00:00" });
      expect(time.value).toBe("09:00");
      fireEvent.change(time, { target: { value: "" } });
      expect(await goToReview()).toHaveTextContent("Collection timeNot set");
      expect((await confirmAndSave()).pickup_time_from).toBeNull();
    });

    it("leaves a job's other times alone", async () => {
      edit({ pickup_time_from: "09:00", pickup_time_to: "12:00" });
      await goToReview();
      const input = await confirmAndSave();
      expect(input.pickup_time_from).toBe("09:00");
      expect(input).not.toHaveProperty("pickup_time_to");
    });

    it("is optional, but needs a date and a real time", () => {
      const check = (values: Record<string, string>, isEdit = false) => validateBooking(values, { isEdit, clientSelected: true, oneOff: false });
      expect(check({ job_date: "2026-11-20" }).pickup_time_from).toBeUndefined();
      expect(check({ job_date: "2026-11-20", pickup_time_from: "14:30" }).pickup_time_from).toBeUndefined();
      expect(check({ job_date: "2026-11-20", pickup_time_from: "25:00" }).pickup_time_from).toMatch(/like 14:30/);
      expect(check({ pickup_time_from: "14:30" }, true).job_date).toMatch(/date this collection time is for/);
      expect(check({ pickup_time_from: "14:30" }).job_date).toBe("Collection date is required");
    });

    it("survives a saved draft", async () => {
      saveDraft(draftKey("newJob", "create"), { vehicle_reg: "AB21 CDE", pickup_time_from: "08:15" });
      renderForm("/jobs/new");
      fireEvent.click(await screen.findByRole("button", { name: "Restore Draft" }));
      await waitFor(() => expect(field("pickup_time_from").value).toBe("08:15"));
    });
  });
});
