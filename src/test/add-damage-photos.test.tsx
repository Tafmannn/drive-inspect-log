import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({ upload: vi.fn(), insert: vi.fn(), log: vi.fn(), prepare: vi.fn(), upsert: vi.fn(), update: vi.fn(), eq: vi.fn() }));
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

import { AddDamagePhotos } from "@/features/jobs/components/AddDamagePhotos";

const pickup = { id: "insp-1", type: "pickup" as const, run_id: "run-1" };
const delivery = { id: "insp-2", type: "delivery" as const, run_id: "run-1" };

beforeEach(() => {
  vi.resetAllMocks();
  h.prepare.mockImplementation(async (f: File) => f);
  h.upload.mockImplementation(async (_f: File, path: string) => ({ url: `https://x/${path}`, backend: "internal", backendRef: path }));
  h.insert.mockResolvedValue({});
  h.log.mockResolvedValue(undefined);
  h.upsert.mockResolvedValue({ error: null });
  h.eq.mockResolvedValue({ error: null });
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});

const open = (inspections: Array<typeof pickup | typeof delivery>) => {
  render(<QueryClientProvider client={new QueryClient()}><AddDamagePhotos job={{ id: "job-1", vehicle_reg: "AB12 CDE", inspections }} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Add damage photos" }));
};
const choose = (n = 2) => fireEvent.change(screen.getByLabelText("Damage photo files"), {
  target: { files: Array.from({ length: n }, (_, i) => new File(["x"], `${i}.jpg`, { type: "image/jpeg" })) },
});
const save = () => screen.getByRole("button", { name: "Save damage" });

describe("AddDamagePhotos", () => {
  it("saves several photos with no details as ordinary collection damage", async () => {
    open([pickup]);
    choose();
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.click(save());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [table, row] = h.upsert.mock.calls[0];
    expect(table).toBe("damage_items");
    expect(row).toMatchObject({ inspection_id: "insp-1", run_id: "run-1", org_id: "org-1", x: null, y: null });
    expect(row).not.toHaveProperty("photo_url");
    expect(h.insert).toHaveBeenCalledTimes(2);
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({
      job_id: "job-1", inspection_id: "insp-1", run_id: "run-1", type: "damage_close_up", label: null, damage_item_id: row.id,
    }));
    // Only the damage answer changes: never the job or its status.
    expect(h.update.mock.calls).toEqual([["inspections", { has_damage: true, damage_declaration: "recorded" }]]);
    expect(h.eq).toHaveBeenCalledWith("id", "insp-1");
  });

  it("asks which stage when both are done, and files it there with the details given", async () => {
    open([pickup, delivery]);
    choose(1);
    await screen.findByAltText("Damage 1");
    expect(save()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("When was it found?"), { target: { value: "delivery" } });
    fireEvent.change(screen.getByLabelText("Where is it? (optional)"), { target: { value: "bonnet" } });
    fireEvent.click(screen.getByRole("button", { name: "Scratch" }));
    fireEvent.change(screen.getByLabelText("Severity (optional)"), { target: { value: "minor" } });
    fireEvent.click(save());
    await waitFor(() => expect(h.log).toHaveBeenCalled());
    expect(h.upsert.mock.calls[0][1]).toMatchObject({ inspection_id: "insp-2", panel_id: "bonnet", damage_types: ["Scratch"], severity: "minor" });
  });

  it("a retry finishes the same damage without duplicating it", async () => {
    h.insert.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("offline"));
    open([pickup]);
    choose();
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(/not fully saved/);
    fireEvent.click(save());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.upsert.mock.calls[0][1].id).toBe(h.upsert.mock.calls[1][1].id);
    const paths = h.upload.mock.calls.map((c) => c[1]);
    expect(paths.slice(2)).toEqual(paths.slice(0, 2));
    expect(new Set(paths).size).toBe(2);
  });
});
