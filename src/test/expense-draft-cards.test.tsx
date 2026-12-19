// @vitest-environment jsdom
/**
 * "Keep Draft" saved the expense on the phone but nothing showed it existed.
 * Drafts now appear as resumable cards at the top of the Expenses list.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const h = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast }));
vi.mock("@/hooks/useJobs", () => ({
  useJob: (id: string) => ({ data: id ? { id, external_job_number: id === "job-a" ? "AX0100" : null } : undefined }),
}));

import { ExpenseDraftCards } from "@/components/ExpenseDraftCards";
import {
  deleteExpenseDraft, listExpenseDrafts, writeExpenseDraft, type ExpenseDraft,
} from "@/lib/expenseDraftStore";

const base: ExpenseDraft = { jobId: "", category: "", amount: "", date: "2026-12-19", time: "10:00", label: "", notes: "" };
const KEYS = ["expense:u1:job-a", "expense:u1:job-b", "expense:u1:", "expense:u1:job-empty", "expense:u2:job-a"];

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}
function renderCards(props: { userId?: string; jobId?: string }) {
  return render(
    <MemoryRouter initialEntries={["/expenses"]}>
      <Routes>
        <Route path="/expenses" element={<ExpenseDraftCards {...props} />} />
        <Route path="/expenses/new" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await Promise.all(KEYS.map((k) => deleteExpenseDraft(k)));
  h.toast.mockReset();
  const receipt = { id: "r1", file: new File(["img"], "receipt.jpg", { type: "image/jpeg" }) };
  await writeExpenseDraft("expense:u1:job-a", { ...base, jobId: "job-a", category: "Fuel", amount: "42.50" }, [receipt]);
  await writeExpenseDraft("expense:u1:job-b", { ...base, jobId: "job-b", category: "Parking", amount: "6" }, []);
  await writeExpenseDraft("expense:u1:", { ...base, jobId: "job-c", category: "Train", amount: "12" }, []);
  await writeExpenseDraft("expense:u1:job-empty", { ...base, jobId: "job-empty" }, []); // autosaved, nothing entered
  await writeExpenseDraft("expense:u2:job-a", { ...base, jobId: "job-a", category: "Tolls", amount: "3" }, []); // another user
});
afterEach(() => cleanup());

describe("listExpenseDrafts", () => {
  it("returns only this user's drafts with content, with when they were saved", async () => {
    const drafts = await listExpenseDrafts("u1");
    expect(drafts.map((d) => d.key).sort()).toEqual(["expense:u1:", "expense:u1:job-a", "expense:u1:job-b"]);
    expect(drafts.every((d) => typeof d.draft.savedAt === "number")).toBe(true);
    expect(drafts.find((d) => d.key === "expense:u1:")?.routeJobId).toBe("");
  });
});

describe("ExpenseDraftCards", () => {
  it("shows every draft on the main list, with job, amount, receipts and 'on this phone'", async () => {
    renderCards({ userId: "u1" });
    const cards = await screen.findAllByRole("region", { name: "Expense draft" });
    expect(cards).toHaveLength(3);
    const fuel = cards.find((c) => within(c).queryByText("Fuel"))!;
    expect(within(fuel).getByText("£42.50")).toBeInTheDocument();
    expect(within(fuel).getByText("Job AX0100")).toBeInTheDocument();
    expect(within(fuel).getByText(/1 receipt$/)).toBeInTheDocument();
    expect(within(fuel).getByText(/on this phone/)).toBeInTheDocument();
    expect(screen.queryByText("Tolls")).toBeNull();
  });

  it("a job's list shows only that job's drafts", async () => {
    renderCards({ userId: "u1", jobId: "job-b" });
    const cards = await screen.findAllByRole("region", { name: "Expense draft" });
    expect(cards).toHaveLength(1);
    expect(within(cards[0]).getByText("Parking")).toBeInTheDocument();
    expect(within(cards[0]).queryByText(/^Job /)).toBeNull();
  });

  it("Resume opens the form the draft was started from", async () => {
    renderCards({ userId: "u1", jobId: "job-a" });
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    expect(await screen.findByTestId("where")).toHaveTextContent("/expenses/new?jobId=job-a");
  });

  it("a draft started from the global add route resumes on that route", async () => {
    renderCards({ userId: "u1", jobId: "job-c" });
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    expect(await screen.findByTestId("where")).toHaveTextContent(/^\/expenses\/new$/);
  });

  it("Discard asks first, then removes the draft", async () => {
    renderCards({ userId: "u1", jobId: "job-a" });
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(screen.getByText(/Discard this draft and its receipts\?/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Expense draft" })).toBeNull());
    expect((await listExpenseDrafts("u1")).map((d) => d.key)).not.toContain("expense:u1:job-a");
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Draft discarded" }));
  });

  it("shows nothing when there are no drafts", async () => {
    const { container } = renderCards({ userId: "nobody" });
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
