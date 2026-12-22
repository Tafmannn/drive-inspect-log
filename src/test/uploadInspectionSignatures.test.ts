import { describe, expect, it, vi, beforeEach } from "vitest";
import { uploadInspectionSignatures } from "@/lib/uploadInspectionSignatures";

const upload = vi.hoisted(() => vi.fn());
vi.mock("@/lib/storage", () => ({ storageService: { uploadImage: upload } }));
vi.mock("@/lib/submitQueue", () => ({ isNetworkError: (e: Error) => e.message === "network" }));

const file = new File(["ink"], "signature.png");
const submit = (offline = false) => uploadInspectionSignatures("job", "delivery", file, file, offline);

describe("inspection signature upload", () => {
  beforeEach(() => { upload.mockReset(); });

  it("queues both files when offline", async () => {
    expect((await submit(true)).needsRetry).toBe(true);
    expect(upload).not.toHaveBeenCalled();
  });

  it("queues on first upload failure despite online status", async () => {
    upload.mockRejectedValueOnce(new Error("network"));
    expect((await submit()).needsRetry).toBe(true);
  });

  it("preserves the first upload when the second drops", async () => {
    upload.mockResolvedValueOnce({ url: "driver" }).mockRejectedValueOnce(new Error("network"));
    expect(await submit()).toEqual({ driverSigUrl: "driver", customerSigUrl: null, needsRetry: true });
  });

  it("allows direct submission only with both references", async () => {
    upload.mockResolvedValueOnce({ url: "driver" }).mockResolvedValueOnce({ url: "customer" });
    expect((await submit()).needsRetry).toBe(false);
    upload.mockResolvedValue({ url: " " });
    expect((await submit()).needsRetry).toBe(true);
  });

  it("keeps the draft on invalid files or non-network errors", async () => {
    await expect(uploadInspectionSignatures("job", "pickup", file, null, false)).rejects.toThrow(/signatures/);
    upload.mockRejectedValueOnce(new Error("denied"));
    await expect(submit()).rejects.toThrow("denied");
  });
});
