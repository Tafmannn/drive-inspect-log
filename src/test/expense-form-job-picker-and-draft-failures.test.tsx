// @vitest-environment jsdom
/**
 * Covers the global "Add expense" route (no jobId in the URL), which needs a
 * job picker, plus the failure paths of local draft storage and of loading an
 * expense for editing. Each failure must be visible to the driver rather than
 * looking like an empty list or a silently saved draft.
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";

beforeAll(() => {
  Object.assign(window.HTMLElement.prototype, {
    scrollIntoView: vi.fn(), hasPointerCapture: vi.fn(), releasePointerCapture: vi.fn(),
  });
});

const h = vi.hoisted(() => {
  type Result = { data: unknown; error: unknown };
  const state = {
    jobSearch: [] as Array<Result | Promise<Result>>,
    jobSearchDefault: { data: [], error: null } as Result,
    selectedJob: { data: null, error: { message: "not found" } } as Result,
    expense: { data: null, error: null } as Result,
    orFilters: [] as string[],
    draftWriteFails: false,
    draftReadFails: false,
  };
  const toast = vi.fn();
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      or: (f: string) => { state.orFilters.push(f); return builder; },
      limit: async () => state.jobSearch.shift() ?? state.jobSearchDefault,
      single: async () => (table === "expenses" ? state.expense : state.selectedJob),
      then: (res: (v: Result) => unknown) => Promise.resolve({ data: [], error: null }).then(res),
    };
    return builder;
  });
  return { state, toast, from };
});

vi.mock("@/hooks/use-toast", () => ({ toast: h.toast }));
vi.mock("@/hooks/useExpenses", () => ({
  useCreateExpense: () => ({ mutateAsync: vi.fn() }),
  useUpdateExpense: () => ({ mutateAsync: vi.fn() }),
  useUploadReceipt: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ canUseGallery: true, user: { id: "u-picker" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: h.from } }));
vi.mock("@/components/AppHeader", () => ({
  AppHeader: ({ title, onBack }: { title: string; onBack?: () => void }) => (
    <header>{title}<button type="button" onClick={onBack}>Back</button></header>
  ),
}));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));
vi.mock("@/lib/mediaResolver", () => ({ resolveMediaUrlAsync: async (url: string) => url }));
vi.mock("@/lib/expenseDraftStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/expenseDraftStore")>();
  return {
    ...real,
    writeExpenseDraft: async (...args: Parameters<typeof real.writeExpenseDraft>) => {
      if (h.state.draftWriteFails) throw new Error("quota exceeded");
      return real.writeExpenseDraft(...args);
    },
    readExpenseDraft: async (key: string) => {
      if (h.state.draftReadFails) throw new Error("IndexedDB blocked");
      return real.readExpenseDraft(key);
    },
  };
});

import { deleteExpenseDraft } from "@/lib/expenseDraftStore";
import { ExpenseForm } from "@/pages/ExpenseForm";

const GLOBAL_KEY = "expense:u-picker:";

function renderForm(path = "/expenses/new") {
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

beforeEach(async () => {
  Object.assign(h.state, {
    jobSearch: [], jobSearchDefault: { data: [], error: null },
    selectedJob: { data: null, error: { message: "not found" } },
    expense: { data: null, error: null }, orFilters: [], draftWriteFails: false, draftReadFails: false,
  });
  h.toast.mockReset();
  await deleteExpenseDraft(GLOBAL_KEY);
  await deleteExpenseDraft("expense:u-picker:job-1");
});
afterEach(() => cleanup());

describe("ExpenseForm job picker (global add route)", () => {
  it("lists jobs, sanitises the search text and lets the driver pick one", async () => {
    h.state.jobSearchDefault = { data: [
      { id: "job-a", external_job_number: "AX0100", vehicle_reg: "AB12 CDE" },
      { id: "job-b", external_job_number: null, vehicle_reg: null },
    ], error: null };
    renderForm();
    const select = await screen.findByLabelText("Job (required)");
    await screen.findByText("AX0100 · AB12 CDE");
    expect(screen.getByText("Unnumbered job · No registration")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Find a job"), { target: { value: "AB12),x.eq.1" } });
    // PostgREST filter syntax characters are stripped before interpolation.
    await waitFor(() => expect(h.state.orFilters).toContain(
      "external_job_number.ilike.%AB12xeq1%,vehicle_reg.ilike.%AB12xeq1%",
    ));

    fireEvent.change(select, { target: { value: "job-a" } });
    expect(select).toHaveValue("job-a");
  });

  it("a failed job search offers a retry instead of 'No jobs are available'", async () => {
    h.state.jobSearch = [{ data: null, error: { message: "offline" } }];
    h.state.jobSearchDefault = { data: [{ id: "job-a", external_job_number: "AX0100", vehicle_reg: "AB12 CDE" }], error: null };
    renderForm();
    const retry = await screen.findByRole("button", { name: /Unable to load jobs/ });
    expect(screen.queryByText("No jobs are available.")).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByText("AX0100 · AB12 CDE")).toBeInTheDocument();
  });

  it("an empty result says no jobs are available", async () => {
    let finish!: () => void;
    h.state.jobSearch = [new Promise(resolve => {
      finish = () => resolve({ data: [], error: null });
    })];
    renderForm();
    expect(await screen.findByText("Loading jobs…")).toBeInTheDocument();
    expect(screen.queryByText("No jobs are available.")).toBeNull();
    finish();
    expect(await screen.findByText("No jobs are available.")).toBeInTheDocument();
  });

  it("discarding from the unsaved-changes dialog clears the draft and leaves", async () => {
    renderForm();
    fireEvent.change(await screen.findByLabelText("Amount (£)"), { target: { value: "9.99" } });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Expenses list")).toBeInTheDocument();
  });

  it("leaves straight away when nothing has been entered", async () => {
    renderForm();
    await screen.findByLabelText("Amount (£)");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("Expenses list")).toBeInTheDocument();
  });
});

describe("ExpenseForm draft storage failures", () => {
  it("says so when a saved draft cannot be restored", async () => {
    h.state.draftReadFails = true;
    renderForm("/expenses/new?jobId=job-1");
    await screen.findByLabelText("Amount (£)");
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Could not restore draft" }));
  });

  it("warns when autosave fails and keeps the driver on the page when Keep Draft fails", async () => {
    h.state.draftWriteFails = true;
    renderForm("/expenses/new?jobId=job-1");
    fireEvent.change(await screen.findByLabelText("Amount (£)"), { target: { value: "12.00" } });
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Expense draft not saved" })), { timeout: 2000 });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep Draft" }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Could not keep draft" })));
    expect(screen.queryByText("Expenses list")).toBeNull();
    expect(screen.getByLabelText("Amount (£)")).toHaveValue(12);
  });
});

describe("ExpenseForm edit load failure", () => {
  it("shows an alert with a retry rather than an empty editable expense", async () => {
    h.state.expense = { data: null, error: { message: "RLS" } };
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, reload } });
    try {
      renderForm("/expenses/exp-9/edit");
      expect(await screen.findByText(/Unable to load this expense/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(reload).toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });
});

describe("ExpenseForm receipt camera on Android", () => {
  it("opens the camera inside the page instead of leaving the app", async () => {
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 10; K) Mobile");
    const getUserMedia = vi.fn(() => new Promise<MediaStream>(() => {}));
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    try {
      renderForm();
      fireEvent.click(await screen.findByRole("button", { name: "Take a photo of a receipt" }));
      expect(await screen.findByRole("dialog", { name: "Receipt" })).toBeInTheDocument();
      expect(getUserMedia).toHaveBeenCalled();
    } finally {
      ua.mockRestore();
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });
});
