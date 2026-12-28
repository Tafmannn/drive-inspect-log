import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SavedInspection } from "@/features/inspection/SavedInspection";
import type { Inspection, JobWithRelations } from "@/lib/types";

const m = vi.hoisted(() => ({ rpc: vi.fn(), upload: vi.fn(), refresh: vi.fn(), clear: vi.fn() }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "u" }, isAdmin: true }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: m.refresh }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: m.rpc, storage: { from: () => ({ upload: m.upload }) } },
}));
vi.mock("@/lib/signatureDraft", () => ({
  clearSignerDraft: m.clear, readSignatureDraft: () => null, signatureToFile: async () => new File(["ink"], "test.png"),
}));
vi.mock("@/components/FullScreenSignature", () => ({
  FullScreenSignature: ({ signer, onConfirm }: { signer: string; onConfirm: (data: object) => void }) =>
    <button onClick={() => onConfirm({ strokes: [1] })}>{signer}</button>,
}));

function show(data: Partial<Inspection> = {}) {
  const job = { id: "job", status: "delivery_complete" } as JobWithRelations;
  const inspection = { id: "saved", type: "delivery", inspected_by_name: "A", customer_name: "B", updated_at: "v1", ...data } as Inspection;
  render(<SavedInspection job={job} inspection={inspection} />);
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
describe("saved inspection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.upload.mockResolvedValue({ error: null });
    m.rpc.mockResolvedValue({ error: null });
  });
  it("adds both signatures to the existing inspection without uploading photos", async () => {
    show();
    click("Driver");
    click("Save missing signatures");
    expect(m.upload).not.toHaveBeenCalled();
    click("Customer");
    click("Save missing signatures");
    await waitFor(() => expect(m.refresh).toHaveBeenCalledOnce());
    expect(m.upload).toHaveBeenCalledTimes(2);
    expect(m.rpc).toHaveBeenCalledWith("complete_missing_signatures", expect.objectContaining({
      p_job: "job", p_inspection: "saved", p_version: "v1", p_driver: true, p_customer: true,
    }));
    expect(m.clear).toHaveBeenCalledTimes(2);
  });
  it("keeps a recorded signature and the draft on a failed upload", async () => {
    show({ driver_signature_url: "existing" });
    expect(screen.queryByRole("button", { name: "Driver" })).toBeNull();
    m.upload.mockResolvedValueOnce({ error: "offline" });
    click("Customer");
    click("Save missing signatures");
    await screen.findByRole("alert");
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.clear).not.toHaveBeenCalled();
    expect(m.upload.mock.calls[0][0]).toMatch(/saved\/.+\/customer.png$/);
  });
  it("retains the draft on a stale version and refreshes", async () => {
    show({ customer_signature_url: "existing" });
    m.rpc.mockResolvedValueOnce({ error: "stale" });
    click("Driver");
    click("Save missing signatures");
    await screen.findByRole("alert");
    expect(m.clear).not.toHaveBeenCalled();
    expect(m.refresh).toHaveBeenCalledOnce();
  });
  it("does not ask for recorded signatures", () => {
    show({ driver_signature_url: "a", customer_signature_url: "b" });
    expect(screen.queryByRole("button")).toBeNull();
  });
});
