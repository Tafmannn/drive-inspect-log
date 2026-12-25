/**
 * Saving a driver onboarding form with boxes left empty. The licence date is a
 * real date in the database, which refuses empty text, so the made-up database
 * here refuses it too.
 */
import { act, render, renderHook, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], sent: [] as Record<string, unknown>[], toast: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => {
  const write = (row: Record<string, unknown>) => {
    h.sent.push(row);
    const refused = row.licence_expiry === "";
    const answer = { data: refused ? null : { ...h.rows[0], ...row }, error: refused ? new Error('invalid input syntax for type date: ""') : null };
    return { select: () => ({ single: async () => answer }) };
  };
  return {
    supabase: {
      from: () => ({
        select: () => ({
          order: async () => ({ data: h.rows, error: null }),
          eq: () => ({ single: async () => ({ data: h.rows[0], error: null }) }),
        }),
        insert: write,
        update: (row: Record<string, unknown>) => ({ eq: () => write(row) }),
      }),
    },
  };
});
vi.mock("@/lib/orgHelper", () => ({ getOrgId: async () => "org-1" }));
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("@/components/AppHeader", () => ({ AppHeader: () => null }));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));

import { createOnboarding, updateOnboarding } from "@/lib/onboardingApi";
import { useOnboardingForm } from "@/features/control/desktop/admin/useOnboardingForm";
import { AdminOnboarding } from "@/pages/AdminOnboarding";

const record = {
  id: "r1", org_id: "org-1", linked_user_id: null, full_name: "Nia Frost", display_name: null, phone: "07700 900333", email: null,
  employment_type: "contractor", trade_plate_number: null, licence_expiry: null, notes: null, status: "draft", reviewed_by: null, reviewed_at: null,
  review_notes: null, headshot_url: null, licence_front_url: null, licence_back_url: null, created_at: "2026-12-20T09:00:00Z", updated_at: "2026-12-20T09:00:00Z",
};
const page = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><AdminOnboarding /></MemoryRouter>
  </QueryClientProvider>,
);
/** The phone form's labels are not tied to their boxes, so each box is found from its label. */
const box = (label: string) => screen.getByText(label).parentElement!.querySelector("input, textarea") as HTMLInputElement;

beforeEach(() => { h.rows = []; h.sent = []; h.toast.mockClear(); });

describe("the phone onboarding form", () => {
  it("starts a form when only the name is filled in", async () => {
    page();
    fireEvent.click(await screen.findByRole("button", { name: "New" }));
    fireEvent.change(box("Full Name *"), { target: { value: "Oz Field" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Record" }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith({ title: "Created" }));
    expect(h.sent).toEqual([{
      org_id: "org-1", full_name: "Oz Field", display_name: null, phone: null, email: null, employment_type: "contractor",
      trade_plate_number: null, licence_expiry: null, notes: null, status: "draft",
    }]);
  });

  it("saves a change to a form that has no licence date", async () => {
    h.rows = [record];
    page();
    fireEvent.click(await screen.findByRole("button", { name: /Nia Frost/ }));
    await waitFor(() => expect(box("Full Name *").value).toBe("Nia Frost"));
    fireEvent.change(box("Email"), { target: { value: "nia@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith({ title: "Updated" }));
    expect(h.sent[0]).toMatchObject({ full_name: "Nia Frost", phone: "07700 900333", email: "nia@example.com", licence_expiry: null });
  });

  it("can take a licence date away again", async () => {
    h.rows = [{ ...record, licence_expiry: "2030-02-11" }];
    page();
    fireEvent.click(await screen.findByRole("button", { name: /Nia Frost/ }));
    await waitFor(() => expect(box("Licence Expiry").value).toBe("11/02/2030"));
    fireEvent.change(box("Licence Expiry"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith({ title: "Updated" }));
    expect(h.sent[0].licence_expiry).toBeNull();
  });
});

describe("the desktop onboarding form", () => {
  it("starts a form when only the name is filled in", async () => {
    const started = vi.fn();
    h.rows = [record];
    const client = new QueryClient();
    const { result } = renderHook(() => useOnboardingForm(null, started), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
    act(() => result.current.set("full_name", "Oz Field"));
    act(() => result.current.save.mutate());
    await waitFor(() => expect(started).toHaveBeenCalledWith("r1"));
    expect(h.sent[0]).toMatchObject({ full_name: "Oz Field", email: null, licence_expiry: null });
  });
});

describe("saving an onboarding form", () => {
  it("keeps what was typed, and a date that was chosen", async () => {
    await createOnboarding({ full_name: " Oz Field ", licence_expiry: "2031-05-01", notes: "Two lines\nof notes" });
    expect(h.sent[0]).toMatchObject({ full_name: "Oz Field", licence_expiry: "2031-05-01", notes: "Two lines\nof notes", phone: null });
  });

  it("changes only what it was given", async () => {
    await updateOnboarding("r1", { status: "pending_review" });
    await updateOnboarding("r1", { phone: "  ", licence_expiry: "2031-05-01" });
    expect(h.sent).toEqual([{ status: "pending_review" }, { phone: null, licence_expiry: "2031-05-01" }]);
  });
});
