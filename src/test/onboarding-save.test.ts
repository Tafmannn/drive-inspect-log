import { it, expect, vi } from "vitest";
import { uploadOnboardingDoc } from "@/lib/onboardingApi";

const db = vi.hoisted(() => ({ update: vi.fn(), eq: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ update: db.update }),
    storage: { from: () => ({
      upload: async () => ({ error: null }),
      createSignedUrl: async () => ({ data: { signedUrl: "fixture-link" }, error: null }),
    }) },
  },
}));

it.each(["headshot", "licence_front", "licence_back"] as const)("checks the saved link for %s", async kind => {
  db.update.mockReturnValue({ eq: db.eq });
  db.eq.mockResolvedValueOnce({ error: { message: "write failed" } });
  const doc = new File(["fixture"], "fixture.jpg");
  await expect(uploadOnboardingDoc("example", kind, doc)).rejects.toThrow("could not be saved");
  expect(db.update).toHaveBeenLastCalledWith({ [kind + "_url"]: "fixture-link" });
  expect(db.eq).toHaveBeenLastCalledWith("id", "example");
  db.eq.mockResolvedValueOnce({ error: null });
  await expect(uploadOnboardingDoc("example", kind, doc)).resolves.toBe("fixture-link");
});
