/**
 * UI V2 inspection steps (odometer & fuel, checklist, photos, review):
 * the new controls write the same values through the same form state, and
 * the review states only what is actually true.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/context/AuthContext", async () => {
  const actual = await vi.importActual<typeof import("@/context/AuthContext")>("@/context/AuthContext");
  return { ...actual, useAuth: () => ({ canUseGallery: false, user: { id: "u1" }, isAdmin: false, isSuperAdmin: false }) };
});
const job = {
  id: "job-1", external_job_number: "AX0001", status: "ready_for_pickup", vehicle_reg: "AB12CDE",
  vehicle_make: "Kia", vehicle_model: "Sportage", vehicle_type: "suv",
  driver_id: "dp-1", inspections: [], photos: [], damage_items: [],
  has_pickup_inspection: false, has_delivery_inspection: false, updated_at: new Date().toISOString(),
};
vi.mock("@/hooks/useJobs", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useJobs")>("@/hooks/useJobs");
  return { ...actual, useJob: () => ({ data: job, isLoading: false, isError: false }) };
});
vi.mock("@/hooks/useDriverGate", () => ({
  useDriverGate: () => ({ status: "active", driverProfileId: "dp-1", onboardingStatus: null, isDriverOnly: true }),
}));

import { InspectionFlow } from "@/pages/InspectionFlow";
import { missingStandardPhotos, PHOTO_TYPES_BY_INSPECTION } from "@/features/inspection/inspectionFormConfig";

function renderAt(step: number, data: Record<string, unknown> = {}, type: "pickup" | "delivery" = "pickup") {
  // An active same-session draft restores silently at its saved step.
  sessionStorage.setItem(`axentra.inspection.session.job-1.${type}`, "1");
  localStorage.setItem(
    `axentra.draft.${type}:job-1`,
    JSON.stringify({ savedAt: new Date().toISOString(), data: { _currentStep: step, _stepOrderVersion: 2, ...data } }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/inspection/job-1/${type}`]}>
        <Routes>
          <Route path="/inspection/:jobId/:inspectionType" element={<InspectionFlow />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const group = (name: RegExp) => screen.getByRole("radiogroup", { name });
const pick = (g: HTMLElement, opt: string) => fireEvent.click(within(g).getByRole("radio", { name: new RegExp(`^${opt.replace("/", "\\/")}$`) }));
const checked = (g: HTMLElement) => within(g).getAllByRole("radio").filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.textContent);

beforeEach(() => {
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  localStorage.clear();
  sessionStorage.clear();
  job.status = "ready_for_pickup";
  job.has_pickup_inspection = false;
});

describe("Odometer & fuel step", () => {
  it("fuel is a radiogroup; picking writes the value and Next moves on", () => {
    renderAt(1);
    expect(screen.getByText("Step 1 of 6 · Odometer & Fuel")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Odometer reading/), { target: { value: "54321" } });
    const fuel = group(/Fuel level/);
    expect(within(fuel).getAllByRole("radio")).toHaveLength(5);
    pick(fuel, "3/4");
    expect(checked(fuel)).toEqual(["3/4"]);
    pick(fuel, "Full");
    expect(checked(fuel)).toEqual(["Full"]);
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(screen.getByText("Step 2 of 6 · Checklist")).toBeInTheDocument();
  });

  it("Next is blocked until fuel is chosen", () => {
    renderAt(1, { odometer: "100" });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(screen.getByText("Step 1 of 6 · Odometer & Fuel")).toBeInTheDocument();
  });
});

describe("Checklist step", () => {
  it("conditions, keys, equipment and wheels write their values", () => {
    renderAt(2);
    pick(group(/Vehicle condition/), "Wet");
    expect(checked(group(/Vehicle condition/))).toEqual(["Wet"]);
    pick(group(/^Light/), "Dark");
    pick(group(/Oil level/), "Issue");
    pick(group(/Water level/), "Ok");
    expect(checked(group(/Oil level/))).toEqual(["Issue"]);

    const keys = screen.getByRole("spinbutton", { name: /Number of keys/ }) as HTMLInputElement;
    expect(screen.getByRole("button", { name: "One fewer key" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "One more key" }));
    fireEvent.click(screen.getByRole("button", { name: "One more key" }));
    expect(keys.value).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "One fewer key" }));
    expect(keys.value).toBe("1");
    fireEvent.change(keys, { target: { value: "3" } });
    expect(keys.value).toBe("3");

    const handbook = group(/^Handbook$/);
    pick(handbook, "Yes");
    pick(group(/^MOT$/), "N/A");
    expect(checked(handbook)).toEqual(["Yes"]);
    expect(checked(group(/^MOT$/))).toEqual(["N/A"]);
    expect(screen.getAllByRole("radiogroup").length).toBeGreaterThanOrEqual(13 + 5);

    expect(screen.queryByRole("radiogroup", { name: /Alloys damaged/ })).toBeNull();
    pick(group(/Alloys or trims/), "Alloys");
    pick(group(/Alloys damaged/), "No");
    expect(checked(group(/Alloys damaged/))).toEqual(["No"]);
    pick(group(/Alloys or trims/), "Trims");
    pick(group(/Wheel trims damaged/), "Yes");
    expect(screen.queryByRole("radiogroup", { name: /Alloys damaged/ })).toBeNull();

    fireEvent.change(screen.getByLabelText("Driver notes"), { target: { value: "Scuff" } });
    expect((screen.getByLabelText("Driver notes") as HTMLTextAreaElement).value).toBe("Scuff");

    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(screen.getByText("Step 3 of 6 · Photos")).toBeInTheDocument();
  });

  it("required conditions and keys still block Next", () => {
    renderAt(2);
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(screen.getByText("Step 2 of 6 · Checklist")).toBeInTheDocument();
  });
});

describe("Photos step", () => {
  it("shows the captured count and a capture tile per required photo", () => {
    renderAt(3);
    expect(screen.getByText("0 of 7")).toBeInTheDocument();
    expect(screen.getAllByText("Tap to capture")).toHaveLength(7);
    expect(screen.getByText("Add photo")).toBeInTheDocument();
  });
});

describe("Signatures step", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect() {}
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(["pickup", "delivery"] as const)("offers full-screen tap-to-sign controls at %s", (type) => {
    if (type === "delivery") {
      job.status = "in_transit";
      job.has_pickup_inspection = true;
    }
    renderAt(type === "pickup" ? 5 : 4, {}, type);
    expect(screen.getAllByText("Tap here to sign")).toHaveLength(2);
    expect(screen.queryByLabelText("Customer signature")).not.toBeInTheDocument();
    expect(screen.getAllByText("Not signed")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Tap here to sign — Customer" }));
    const editor = screen.getByRole("dialog", { name: "Customer signature" });
    expect(editor).toHaveClass("signature-editor");
    expect(within(editor).getByLabelText("Customer signature")).toHaveClass("signature-editor-canvas", "touch-none");
    expect(within(editor).getByRole("button", { name: "Confirm signature" })).toBeDisabled();
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Customer signature" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(screen.getByRole("button", { name: "Tap here to sign — Customer" })).toBeInTheDocument(); // unsigned still cannot proceed
  });

  it("restores confirmed vectors even when the inspection reopens directly at review", () => {
    const draft = JSON.stringify({ ref: { w: 300, h: 120 }, strokes: [[[10, 20], [80, 100]]] });
    sessionStorage.setItem("axentra.signature.pickup.job-1.driver", draft);
    sessionStorage.setItem("axentra.signature.pickup.job-1.customer", draft);
    renderAt(6, { driverName: "Dee", customerName: "Pat" });
    expect(screen.getAllByText("Signed")).toHaveLength(2);
    expect(screen.getByText("Step 6 of 6 · Review")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Customer signature" })).not.toBeInTheDocument();
  });

  it("never restores unconfirmed editor ink as a completed signature", () => {
    const draft = JSON.stringify({ ref: { w: 300, h: 120 }, strokes: [[[10, 20], [80, 100]]] });
    sessionStorage.setItem("axentra.signature.pickup.job-1.driver.editing", draft);
    sessionStorage.setItem("axentra.signature.pickup.job-1.customer.editing", draft);
    renderAt(5, { driverName: "Dee", customerName: "Pat" });
    expect(screen.getAllByText("Not signed")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(screen.getByText("Step 5 of 6 · Signatures")).toBeInTheDocument();
  });

  it("restores both signers independently and clears only the chosen signature", () => {
    const driver = "axentra.signature.pickup.job-1.driver";
    const customer = "axentra.signature.pickup.job-1.customer";
    const draft = JSON.stringify({ ref: { w: 300, h: 120 }, strokes: [[[10, 20], [80, 100]]] });
    sessionStorage.setItem(driver, draft);
    sessionStorage.setItem(customer, draft);
    renderAt(5, { driverName: "Dee", customerName: "Pat" });
    expect(screen.getAllByText("Signed")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Clear customer signature" }));
    expect(sessionStorage.getItem(customer)).toBeNull();
    expect(sessionStorage.getItem(driver)).toBe(draft);
    expect(screen.getByRole("button", { name: "Clear driver signature" })).toBeInTheDocument();
    expect(screen.getByText("Not signed")).toBeInTheDocument();
  });
});

describe("Review step", () => {
  it("states signatures in words and damage only as declared", () => {
    renderAt(6, { odometer: "54321", fuelLevel: "3/4", driverName: "Dee", customerName: "Pat", damageDeclaration: "none_found" });
    expect(screen.getByText("None found (confirmed)")).toBeInTheDocument();
    expect(screen.getAllByText("Not signed")).toHaveLength(2);
    expect(screen.getByText("AX0001")).toBeInTheDocument();
  });

  it("an unanswered damage step is 'Not stated', never 'none'", () => {
    renderAt(6, { odometer: "1", fuelLevel: "Full" });
    expect(screen.getByText("Not stated")).toBeInTheDocument();
    expect(screen.queryByText(/None found/)).toBeNull();
  });

  it("names the photos still missing and goes back to the photo step", () => {
    renderAt(6, { odometer: "1", fuelLevel: "Full" });
    expect(screen.getByRole("alert")).toHaveTextContent(/Front, Rear, Driver Side, Passenger Side, Interior, Dashboard, Fuel Gauge/);
    fireEvent.click(screen.getByRole("button", { name: "Add missing photos" }));
    expect(screen.getByText(/Step 3 of 6/)).toBeInTheDocument();
  });

  it("delivery goes back to its own photo step", () => {
    job.status = "pickup_complete";
    job.has_pickup_inspection = true;
    renderAt(5, { odometer: "1", fuelLevel: "Full" }, "delivery");
    fireEvent.click(screen.getByRole("button", { name: "Add missing photos" }));
    expect(screen.getByText(/Step 2 of 5/)).toBeInTheDocument();
  });

  it("only lists what is missing", () => {
    const file = new File(["x"], "p.jpg");
    const all = Object.fromEntries(PHOTO_TYPES_BY_INSPECTION.pickup.map((p) => [p.key, file]));
    expect(missingStandardPhotos("pickup", { standardPhotos: all })).toEqual([]);
    expect(missingStandardPhotos("pickup", { standardPhotos: { ...all, pickup_exterior_driver_side: null } })).toEqual(["Driver Side"]);
  });
});

describe("Driver notes (visual refinement)", () => {
  it("is visibly optional, labelled and described, with a comfortable writing area", () => {
    renderAt(2);
    const notes = screen.getByLabelText("Driver notes") as HTMLTextAreaElement;
    expect(notes.tagName).toBe("TEXTAREA");
    expect(notes).not.toBeRequired();
    expect(screen.getByText("Optional")).toBeInTheDocument();
    expect(notes.getAttribute("aria-describedby")).toBe("notes-help");
    expect(document.getElementById("notes-help")?.textContent).toMatch(/Shown on the report/);
    expect(notes.className).toMatch(/min-h-\[112px\]/);
  });

  it("restores a saved note from the draft (offline / resume)", () => {
    renderAt(2, { notes: "Keys left with reception" });
    expect((screen.getByLabelText("Driver notes") as HTMLTextAreaElement).value).toBe("Keys left with reception");
  });

  it("autosaves an edited note into the local draft", async () => {
    renderAt(2);
    fireEvent.change(screen.getByLabelText("Driver notes"), { target: { value: "Light scuff, nearside rear" } });
    await new Promise((r) => setTimeout(r, 700)); // autosave debounce is 500ms
    const saved = JSON.parse(localStorage.getItem("axentra.draft.pickup:job-1") ?? "{}");
    expect(saved.data?.notes).toBe("Light scuff, nearside rear");
  });
});
