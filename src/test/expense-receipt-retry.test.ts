import { describe, it, expect, vi, beforeEach } from "vitest";
import { uploadReceipt } from "@/lib/expenseApi";
const mocks = vi.hoisted(() => ({ lookup: vi.fn(), upload: vi.fn(), sign: vi.fn(), insert: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.lookup }) }), insert: mocks.insert }),
    storage: { from: () => ({ upload: mocks.upload, createSignedUrl: mocks.sign }) },
  },
}));
vi.mock("@/lib/orgHelper", () => ({ getOrgId: () => "org" }));

const receiptId = "11111111-1111-4111-8111-111111111111";
const path = "expense/" + receiptId + ".jpg";
const file = new File(["photo"], "receipt.jpg", { type: "image/jpeg" });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.lookup.mockReset().mockResolvedValue({ data: null, error: null });
  mocks.upload.mockReset().mockResolvedValue({ error: null });
  mocks.sign.mockReset().mockResolvedValue({ data: { signedUrl: "https://example.test/receipt" }, error: null });
  mocks.insert.mockReset().mockResolvedValue({ error: null });
});

describe("receipt upload idempotence", () => {
  it("does not re-upload an already committed receipt", async () => {
    mocks.lookup.mockResolvedValue({ data: { id: receiptId, expense_id: "expense", backend_ref: path }, error: null });
    await uploadReceipt("expense", file, receiptId);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("resumes a storage upload completed before the database record", async () => {
    mocks.upload.mockResolvedValue({ error: { statusCode: "409", message: "Already exists" } });
    await uploadReceipt("expense", file, receiptId);
    expect(mocks.upload).toHaveBeenCalledWith(path, file);
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ id: receiptId, expense_id: "expense", backend_ref: path }));
  });
  it("does not treat a different expense as a successful retry", async () => {
    mocks.lookup.mockResolvedValue({ data: { id: receiptId, expense_id: "other", backend_ref: "other/file" }, error: null });
    await expect(uploadReceipt("expense", file, receiptId)).rejects.toThrow("Receipt reference conflict");
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
