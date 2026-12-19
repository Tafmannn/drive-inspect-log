import { renderHook, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { useProfilePhotoUrl } from "@/hooks/useProfilePhoto";
const resolve = vi.hoisted(() => vi.fn());
vi.mock("@/lib/profilePhotoUtils", () => ({ resolveProfilePhotoUrl: resolve }));
describe("profile photo privacy across navigation", () => {
  it("never displays a previous profile's signed URL", async () => {
    resolve.mockImplementation(async (path: string) => path === "a.png" ? "signed-a" : "signed-b");
    const { result, rerender } = renderHook(({ path }) => useProfilePhotoUrl(path), { initialProps: { path: "a.png" as string | null } });
    await waitFor(() => expect(result.current).toBe("signed-a"));
    rerender({ path: "b.png" });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe("signed-b"));
    rerender({ path: null });
    expect(result.current).toBeNull();
  });
});
