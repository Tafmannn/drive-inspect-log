import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const h = vi.hoisted(() => ({ job: {} as Record<string, unknown>, upload: vi.fn(), insert: vi.fn(), log: vi.fn(), prepare: vi.fn(), upsert: vi.fn(), update: vi.fn(), eq: vi.fn() }));
vi.mock("@/hooks/useJobs", () => ({ useJob: () => ({ data: h.job, isLoading: false }) }));
vi.mock("@/features/damage/useCatalogueBodyType", () => ({ useCatalogueBodyType: () => null }));
vi.mock("@/components/AppHeader", () => ({ AppHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/lib/storage", () => ({ storageService: { uploadImage: h.upload } }));
vi.mock("@/lib/api", () => ({ insertPhoto: h.insert, logJobActivity: h.log }));
vi.mock("@/lib/orgHelper", () => ({ getOrgId: async () => "org-1" }));
vi.mock("@/lib/capturedPhoto", () => ({ prepareCapturedPhoto: h.prepare }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: (table: string) => ({
    upsert: (...a: unknown[]) => h.upsert(table, ...a),
    update: (v: unknown) => { h.update(table, v); return { eq: h.eq }; },
  }) },
}));
import { AddDamage } from "@/pages/AddDamage";

const saved = { id: "d0", inspection_id: "insp-1", panel_id: "roof", area: "Roof", item: "Roof", damage_types: ["Dent"], severity: "minor" };

beforeEach(() => {
  vi.resetAllMocks();
  h.job = {
    id: "job-1", status: "pickup_complete", vehicle_reg: "AB12 CDE", vehicle_type: "Saloon",
    inspections: [{ id: "insp-1", type: "pickup", run_id: "run-1" }], damage_items: [saved],
  };
  h.prepare.mockImplementation(async (f: File) => f);
  h.upload.mockImplementation(async (_f: File, path: string) => ({ url: `https://x/${path}`, backend: "internal", backendRef: path }));
  h.insert.mockResolvedValue({});
  h.log.mockResolvedValue(undefined);
  h.upsert.mockResolvedValue({ error: null });
  h.eq.mockResolvedValue({ error: null });
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  // Desktop layout: the editor opens beside the diagram, as in damage-inspector.test.
  window.matchMedia = ((q: string) => ({
    matches: q.includes("min-width"), media: q, addEventListener: () => {}, removeEventListener: () => {},
  })) as never;
});

const open = (stage = "pickup") => render(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[`/jobs/job-1/damage/${stage}`]}>
      <Routes><Route path="/jobs/:jobId/damage/:stage" element={<AddDamage />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);
const choose = (type = "image/jpeg") => fireEvent.change(document.querySelector('input[type="file"]')!, {
  target: { files: [new File(["x"], "a", { type })] },
});
async function fillAndSave() {
  fireEvent.click(document.querySelector('[data-panel-id="bonnet"]')!);
  fireEvent.click(await screen.findByRole("button", { name: "Scratch" }));
  fireEvent.click(screen.getByRole("radio", { name: "Minor" }));
  choose();
  await screen.findByAltText(/photo 1/);
  fireEvent.click(screen.getByRole("button", { name: "Save damage" }));
}

describe("AddDamage page", () => {
  it("uses the normal diagram and saves to the submitted collection, leaving the job alone", async () => {
    open();
    expect(screen.getByText("Add collection damage")).toBeInTheDocument();
    expect(screen.getByText("Recorded damages (1)")).toBeInTheDocument();
    expect(screen.queryByText(/found no damage/)).toBeNull();
    await fillAndSave();
    await waitFor(() => expect(h.log).toHaveBeenCalled());
    const row = h.upsert.mock.calls[0][1];
    expect(row).toMatchObject({
      inspection_id: "insp-1", run_id: "run-1", org_id: "org-1", panel_id: "bonnet", view_id: "top",
      damage_types: ["Scratch"], severity: "minor",
    });
    expect(row.panel_position).not.toBeNull();
    expect(row).not.toHaveProperty("photo_url");
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({
      inspection_id: "insp-1", type: "damage_close_up", label: null, damage_item_id: row.id,
    }));
    expect(h.update.mock.calls).toEqual([["inspections", { has_damage: true, damage_declaration: "recorded" }]]);
    expect(await screen.findByText("Record vehicle damage")).toBeInTheDocument();
  });

  it("keeps a damage that failed to save, and trying again does not duplicate it", async () => {
    h.insert.mockRejectedValueOnce(new Error("offline"));
    open();
    await fillAndSave();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(h.log).toHaveBeenCalled());
    expect(h.upsert.mock.calls[0][1].id).toBe(h.upsert.mock.calls[1][1].id);
    expect(h.upload.mock.calls[0][1]).toBe(h.upload.mock.calls[1][1]);
  });

  it("says so when a chosen photo cannot be used", async () => {
    open();
    fireEvent.click(document.querySelector('[data-panel-id="bonnet"]')!);
    await screen.findByRole("button", { name: "Scratch" });
    choose("image/heic");
    expect(await screen.findByText(/JPG or PNG/)).toBeInTheDocument();
  });

  it("is not offered for a stage that has not been submitted", () => {
    open("delivery");
    expect(screen.getByText(/once this stage has been submitted/)).toBeInTheDocument();
  });
});
