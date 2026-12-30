import { beforeEach, expect, it, vi } from "vitest";
import { archiveClient, restoreClient, getClientRateCardRow, upsertClientRateCard } from "@/lib/clientApi";

const db = vi.hoisted(() => ({
  from: vi.fn(), update: vi.fn(), eq: vi.fn(), select: vi.fn(), maybeSingle: vi.fn(), upsert: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: db }));
vi.mock("@/lib/orgHelper", () => ({ getOrgId: async () => "fixture-org" }));
beforeEach(() => {
  vi.clearAllMocks();
  db.from.mockReturnValue(db);
  db.select.mockReturnValue(db);
  db.update.mockReturnValue(db);
  db.eq.mockReturnValue(db);
});

it.each([
  { active: false, change: archiveClient },
  { active: true, change: restoreClient },
])("only changes the selected client's active flag to $active and reports a failed write", async ({ active, change }) => {
  db.eq.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: new Error("Write failed") });
  await change("chosen");
  expect(db.from).toHaveBeenCalledWith("clients");
  expect(db.update).toHaveBeenCalledWith({ is_active: active });
  expect(db.eq).toHaveBeenCalledWith("id", "chosen");
  await expect(change("chosen")).rejects.toThrow("Write failed");
});

it("distinguishes a missing rate card from a failed read", async () => {
  db.maybeSingle.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ error: new Error("Offline") });
  await expect(getClientRateCardRow("chosen")).resolves.toBeNull();
  expect(db.eq).toHaveBeenCalledWith("client_id", "chosen");
  await expect(getClientRateCardRow("chosen")).rejects.toThrow("Offline");
  expect(db.upsert).not.toHaveBeenCalled();
});

it("keeps a zero minimum when saving the selected client's rate card", async () => {
  const rates = {
    rate_per_mile: 1.2, minimum_charge: 0, agreed_price: null, waiting_rate_per_hour: null,
    rate_card_active: true, rate_card_notes: null,
  };
  db.upsert.mockResolvedValueOnce({ error: null });
  await upsertClientRateCard("chosen", rates);
  expect(db.from).toHaveBeenCalledWith("client_rate_cards");
  expect(db.upsert).toHaveBeenCalledWith({ ...rates, org_id: "fixture-org", client_id: "chosen" }, { onConflict: "client_id" });
});
