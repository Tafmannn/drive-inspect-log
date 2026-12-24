import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ calls: [] as Array<{ table: string; op: string; value?: Record<string, unknown> }>, others: [] as unknown[], removed: [{ id: "d1" }] as unknown[], photoError: null as unknown, log: vi.fn() }));
vi.mock("@/lib/api", () => ({ insertPhoto: vi.fn(), logJobActivity: h.log }));
vi.mock("@/lib/storage", () => ({ storageService: {} }));
vi.mock("@/lib/orgHelper", () => ({ getOrgId: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: (table: string) => {
    let op = "select"; let value: Record<string, unknown> | undefined;
    const q: Record<string, unknown> = {
      update: (v: Record<string, unknown>) => { op = "update"; value = v; return q; },
      then: (done: (r: unknown) => void) => {
        h.calls.push({ table, op, value });
        const data = table === "photos" ? [{ id: "p1" }] : op === "select" ? h.others : h.removed;
        done({ data, error: table === "photos" ? h.photoError : null });
      },
    };
    for (const k of ["select", "eq", "neq", "is", "limit"]) q[k] = () => q;
    return q;
  } },
}));
import { removeDamage, type DamageStage } from "@/features/jobs/lib/addedDamage";

const stage = { type: "pickup", label: "Collection", inspection: { id: "i1", type: "pickup" } } as DamageStage;
const item = { id: "d1", inspection_id: "i1", panel_id: "front_right_door" } as never;
const writes = () => h.calls.filter((c) => c.op === "update").map((c) => c.table);

beforeEach(() => { h.calls = []; h.others = []; h.removed = [{ id: "d1" }]; h.photoError = null; h.log.mockReset().mockResolvedValue(undefined); });

describe("removeDamage", () => {
  it("hides the damage and photos, keeping the damage answer while others remain", async () => {
    h.others = [{ id: "d2" }];
    await removeDamage("j", stage, item);
    expect(writes()).toEqual(["photos", "damage_items"]);
    expect(h.calls.at(-1)!.value).toHaveProperty("archived_at", expect.any(String));
    expect(h.log).toHaveBeenCalledWith("j", "damage_removed_by_admin", undefined, undefined, expect.stringContaining("Front Right Door"));
  });
  it("the last one leaves damage 'not stated', never a claim that none was found", async () => {
    await removeDamage("j", stage, item);
    expect(h.calls.find((c) => c.table === "inspections")!.value).toEqual({ has_damage: false, damage_declaration: null });
  });
  it("leaves the damage listed when a step fails, and reports a removal that did nothing", async () => {
    h.photoError = new Error("offline");
    await expect(removeDamage("j", stage, item)).rejects.toThrow();
    expect(writes()).not.toContain("damage_items");
    h.photoError = null; h.removed = [];
    await expect(removeDamage("j", stage, item)).rejects.toThrow("not removed");
    expect(h.log).not.toHaveBeenCalled();
  });
});
