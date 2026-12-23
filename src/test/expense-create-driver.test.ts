import { beforeEach, describe, expect, it, vi } from "vitest";
import { createExpense } from "@/lib/expenseApi";

const db = vi.hoisted(() => ({
  insert: vi.fn(), select: vi.fn(), eq: vi.fn(), single: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => db } }));
vi.mock("@/lib/orgHelper", () => ({ getOrgId: async () => "org" }));

const input = { job_id: "job", amount: 12, category: "Fuel", date: "2026-12-19", requestId: "draft" };
beforeEach(() => {
  vi.resetAllMocks();
  db.select.mockReturnThis();
  db.eq.mockReturnThis();
  db.insert.mockResolvedValue({ error: null });
  db.single.mockResolvedValue({ data: { ...input, currency: "GBP", id: "draft" }, error: null });
});

describe("Driver expense persistence", () => {
  it("writes without RETURNING and reads the specific saved row separately", async () => {
    expect((await createExpense(input)).id).toBe("draft");
    expect(db.insert).toHaveBeenCalledWith(expect.objectContaining({ id: "draft", org_id: "org" }));
    expect(db.eq.mock.calls).toEqual([["id", "draft"], ["job_id", "job"], ["org_id", "org"]]);
  });
  it("recovers a lost acknowledgement without inserting another expense", async () => {
    db.single.mockResolvedValueOnce({ error: { code: "NETWORK" } });
    await expect(createExpense(input)).rejects.toMatchObject({ code: "NETWORK" });
    db.insert.mockResolvedValueOnce({ error: { code: "23505" } });
    expect((await createExpense(input)).id).toBe("draft");
    expect(db.insert.mock.calls.map(([row]) => row.id)).toEqual(["draft", "draft"]);
  });
  it("does not attach a receipt to a conflicting saved draft", async () => {
    db.insert.mockResolvedValue({ error: { code: "23505" } });
    await expect(createExpense({ ...input, amount: 99 })).rejects.toThrow("EXPENSE_DRAFT_CONFLICT");
  });
  it("propagates denied writes without attempting a read", async () => {
    db.insert.mockResolvedValue({ error: { code: "42501" } });
    await expect(createExpense(input)).rejects.toMatchObject({ code: "42501" });
    expect(db.select).not.toHaveBeenCalled();
  });
});
