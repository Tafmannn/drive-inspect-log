/**
 * WORKFLOW-007: if creating a new expense succeeds but a receipt upload
 * fails afterwards, the old handleSubmit had no memory of the successful
 * create — tapping "Save" again (the only recovery affordance shown)
 * called createExpense a second time, producing a duplicate expense
 * record for the same job/amount. This renders the actual page and drives
 * two real submit clicks to prove only one expense is ever created.
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

// Radix Select needs these DOM APIs, which jsdom doesn't implement.
beforeAll(() => {
  Object.assign(window.HTMLElement.prototype, {
    scrollIntoView: vi.fn(),
    hasPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
  });
});

const mockToast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({ toast: (...a: unknown[]) => mockToast(...a) }));

const mockCreateExpense = vi.fn();
const mockUpdateExpense = vi.fn();
const mockUploadReceipt = vi.fn();
vi.mock("@/hooks/useExpenses", () => ({
  useCreateExpense: () => ({ mutateAsync: (...a: unknown[]) => mockCreateExpense(...a) }),
  useUpdateExpense: () => ({ mutateAsync: (...a: unknown[]) => mockUpdateExpense(...a) }),
  useUploadReceipt: () => ({ mutateAsync: (...a: unknown[]) => mockUploadReceipt(...a) }),
}));

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ canUseGallery: true }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({ eq: () => table === "expense_receipts"
        ? Promise.resolve({ data: [
            { id: "receipt-1", url: "https://example.test/receipt-1.jpg" },
            { id: "receipt-2", url: "https://example.test/receipt-2.jpg" },
          ], error: null })
        : { single: () => Promise.resolve({ data: table === "expenses"
            ? { id: "exp-1", job_id: "job-1", category: "Fuel", amount: 42.50, date: "2026-12-18", notes: "Original notes" }
            : { id: "job-1", external_job_number: "AX0098", vehicle_reg: "AB12 CDE" }, error: null }) } }),
    }),
  },
}));

vi.mock("@/components/AppHeader", () => ({ AppHeader: ({ title }: { title: string }) => <header>{title}</header> }));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));
vi.mock("@/lib/mediaResolver", () => ({ resolveMediaUrlAsync: async (url: string) => url }));

// Radix Select's listbox portal doesn't drive reliably in jsdom; swap in a
// plain native <select> for this test so category selection is a simple,
// robust fireEvent.change instead of simulating pointer/portal interactions
// unrelated to the defect under test.
vi.mock("@/components/ui/select", async () => {
  const React = await import("react");
  type WithChildren = { children?: React.ReactNode };
  return {
    Select: ({ value, onValueChange, children }: WithChildren & { value: string; onValueChange: (v: string) => void }) => (
      <select
        aria-label="Category"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
      >
        {React.Children.toArray(children).flatMap((child) =>
          React.Children.toArray((child as React.ReactElement<WithChildren>)?.props?.children),
        )}
      </select>
    ),
    SelectTrigger: ({ children }: WithChildren) => <>{children}</>,
    SelectValue: () => null,
    SelectContent: ({ children }: WithChildren) => <>{children}</>,
    SelectItem: ({ value, children }: WithChildren & { value: string }) => <option value={value}>{children}</option>,
  };
});

import { deleteExpenseDraft } from "@/lib/expenseDraftStore";
import { ExpenseForm } from "@/pages/ExpenseForm";

function renderForm(path = "/expenses/new?jobId=job-1") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/expenses/new" element={<ExpenseForm />} />
        <Route path="/expenses/:expenseId/edit" element={<ExpenseForm />} />
        <Route path="/expenses" element={<div>Expenses list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function fillRequiredFields() {
  const amountInput = screen.getByLabelText("Amount (£)");
  fireEvent.change(amountInput, { target: { value: "42.50" } });
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "Fuel" } });
}

beforeEach(async () => {
  await deleteExpenseDraft("expense:local:job-1");
  mockToast.mockReset();
  mockCreateExpense.mockReset();
  mockUpdateExpense.mockReset();
  mockUploadReceipt.mockReset();
});

describe("ExpenseForm — existing receipt viewer is read-only", () => {
  it("opens, navigates, zooms and closes without saving or losing the edited expense", async () => {
    mockUpdateExpense.mockResolvedValue(undefined);
    renderForm("/expenses/exp-1/edit?jobId=job-1");
    const thumbnails = await screen.findAllByAltText("Receipt");
    expect(thumbnails).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("Notes (optional)"), { target: { value: "Edited locally" } });

    fireEvent.click(thumbnails[0]);
    expect(mockUpdateExpense).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("img")).toHaveAttribute("src", "https://example.test/receipt-1.jpg");
    fireEvent.click(within(dialog).getByLabelText("Next photo"));
    expect(within(dialog).getByRole("img")).toHaveAttribute("src", "https://example.test/receipt-2.jpg");
    const zoom = within(dialog).getAllByRole("button").find((button) => button.querySelector("svg.lucide-zoom-in"))!;
    fireEvent.click(zoom);
    expect(within(dialog).getByRole("img")).toHaveStyle({ transform: "scale(2)" });
    fireEvent.click(within(dialog).getByLabelText("Close photo"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Notes (optional)")).toHaveValue("Edited locally");
    expect(mockUpdateExpense).not.toHaveBeenCalled();
    expect(mockCreateExpense).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Saved" }));
    expect(screen.queryByText("Expenses list")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await screen.findByText("Expenses list");
    expect(mockUpdateExpense).toHaveBeenCalledTimes(1);
    expect(mockUpdateExpense).toHaveBeenCalledWith(expect.objectContaining({ id: "exp-1", notes: "Edited locally" }));
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Saved" }));
  });
});

describe("ExpenseForm — no duplicate expense on retry after a partial failure (WORKFLOW-007)", () => {
  it("does not call createExpense again on a retried submit after receipt upload failure", async () => {
    mockCreateExpense.mockResolvedValue({ id: "exp-1" });
    // First upload attempt fails, second (retry) succeeds.
    mockUploadReceipt.mockRejectedValueOnce(new Error("network error")).mockResolvedValueOnce(undefined);

    renderForm();
    await screen.findByLabelText("Amount (£)");
    fillRequiredFields();

    // Attach one receipt file so the upload step actually runs.
    const cameraInput = document.querySelector('input[type="file"][capture="environment"]') as HTMLInputElement;
    const file = new File(["x"], "receipt.jpg", { type: "image/jpeg" });
    fireEvent.change(cameraInput, { target: { files: [file] } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockCreateExpense).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockUploadReceipt).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Expense saved.*pending/)).toBeInTheDocument();
    expect(screen.getByText("Receipt upload failed")).toBeVisible();
    expect(document.querySelectorAll('button[type="submit"]')).toHaveLength(1);
    // Retry after durable checkpoint completes and button is enabled.
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry upload" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Retry upload" }));

    await waitFor(() => expect(mockUploadReceipt).toHaveBeenCalledTimes(2));
    expect(mockCreateExpense).toHaveBeenCalledTimes(1);
  });
});

describe("Expense additional reliability", () => {
  it("keeps an expense draft with its supplier, VAT and receipt", async () => {
    const ui = renderForm();
    await screen.findByLabelText("Amount (£)");
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText("Supplier (optional)"), { target: { value: "Fuel station" } });
    fireEvent.change(screen.getByLabelText("VAT on receipt (£, optional)"), { target: { value: "5.00" } });
    const cameraInput = document.querySelector('input[type="file"][capture="environment"]') as HTMLInputElement;
    fireEvent.change(cameraInput, { target: { files: [new File(["receipt"], "receipt.jpg", { type: "image/jpeg" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep Draft" }));
    await screen.findByText("Expenses list");
    ui.unmount();
    renderForm();
    expect(await screen.findByLabelText("Supplier (optional)")).toHaveValue("Fuel station");
    expect(screen.getByLabelText("VAT on receipt (£, optional)")).toHaveValue(5);
    expect(screen.getByAltText("Receipt 1")).toBeInTheDocument();
  });

  it("uploads new receipts when editing, retries only unuploaded files", async () => {
    mockUpdateExpense.mockResolvedValue(undefined);
    mockUploadReceipt.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce(undefined);
    renderForm("/expenses/exp-1/edit?jobId=job-1");
    await screen.findByLabelText("Amount (£)");
    const cameraInput = document.querySelector('input[type="file"][capture="environment"]') as HTMLInputElement;
    const first = new File(["one"], "one.jpg", { type: "image/jpeg" });
    const second = new File(["two"], "two.jpg", { type: "image/jpeg" });
    fireEvent.change(cameraInput, { target: { files: [first] } });
    fireEvent.change(cameraInput, { target: { files: [second] } });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(await screen.findByText(/Expense saved.*pending/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry upload" }));
    await screen.findByText("Expenses list");
    expect(mockUploadReceipt.mock.calls.map(([arg]) => arg.file.name)).toEqual(["one.jpg", "two.jpg", "two.jpg"]);
  });
});

describe("Expense feedback distinguishes save errors from upload failures", () => {
  it.each([
    [{ code: "42501" }, "Save blocked"],
    [new Error("EXPENSE_DRAFT_CONFLICT"), "already saved"],
    [new Error("private diagnostic"), "confirm the save"],
  ] as const)("shows safe feedback for %s", async (failure, message) => {
    mockCreateExpense.mockRejectedValueOnce(failure);
    renderForm();
    await screen.findByLabelText("Amount (£)");
    fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect(alert).not.toHaveTextContent("private diagnostic");
    expect(screen.queryByText("Retry upload")).toBeNull();
    expect(mockUploadReceipt).not.toHaveBeenCalled();
  });

  it("blocks invalid input before any save or retry", async () => {
    renderForm();
    const amount = await screen.findByLabelText("Amount (£)");
    const save = screen.getByRole("button", { name: "Save" });
    fireEvent.click(save);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Category required" }));
    fillRequiredFields();
    fireEvent.change(amount, { target: { value: "0" } });
    fireEvent.click(save);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Invalid amount" }));
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText(/VAT on receipt/), { target: { value: "50" } });
    fireEvent.click(save);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Check the VAT amount" }));
    expect(mockCreateExpense).not.toHaveBeenCalled();
  });

  it("clears stale upload feedback when the last pending file is removed", async () => {
    mockCreateExpense.mockResolvedValue({ id: "exp-1" });
    mockUploadReceipt.mockRejectedValueOnce(new Error("offline"));
    renderForm();
    await screen.findByLabelText("Amount (£)");
    fillRequiredFields();
    const input = document.querySelector('input[capture="environment"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "one.jpg", { type: "image/jpeg" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Receipt upload failed");
    fireEvent.click(screen.getByRole("button", { name: "Remove receipt 1" }));
    expect(screen.queryByText("Retry upload")).toBeNull();
    expect(screen.queryByText("Receipt upload failed")).toBeNull();
    expect(mockCreateExpense).toHaveBeenCalledTimes(1);
  });
});
