import { describe, expect, it, vi } from "vitest";
import { listActiveJobs } from "@/lib/api";

const { from, eq, retry } = vi.hoisted(() => ({
  from: vi.fn(), eq: vi.fn().mockReturnThis(), retry: vi.fn().mockReturnThis(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));

function respond(status: number) {
  const chain = vi.fn().mockReturnThis();
  from.mockReturnValueOnce({
    eq, retry, select: chain, order: chain, in: chain, status,
    data: [{ id: "j1", driver_id: "d1" }],
    error: status === 200 ? null : { message: "Unavailable" },
  });
}

describe("driver summary read", () => {
  it("filters at source, skips pricing and leaves retries to the query", async () => {
    respond(200);
    const result = await listActiveJobs("d1");
    expect(from.mock.calls).toEqual([["jobs"]]);
    expect(eq).toHaveBeenCalledWith("driver_id", "d1");
    expect(retry).toHaveBeenCalledWith(false);
    expect(result[0]).toMatchObject({ id: "j1", driver_id: "d1", total_price: null });
  });
  it("preserves the HTTP status so a rejected session is never retried as a network failure", async () => {
    respond(401);
    await expect(listActiveJobs("d1")).rejects.toMatchObject({ status: 401 });
  });
});
