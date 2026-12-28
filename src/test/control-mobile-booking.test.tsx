import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BookingGaps, ScheduleChanges } from "@/features/jobs/components/BookingChecks";
import { BookingConflict } from "@/lib/bookingConflict";
import { updateJob } from "@/lib/api";
import { UserDetailEditor } from "@/features/users/components/UserDetailEditor";

const h = vi.hoisted(() => ({ role: vi.fn(), price: vi.fn(), version: "initial", writes: 0 }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from(table: string) {
    const filters: Record<string,string> = {};
    return {
      eq(key: string, value: string) { filters[key] = value; return this; },
      select() { return this; }, update() { return this; },
      single: async () => ({ data: { name: "Test Fleet" }, error: null }),
      async maybeSingle() {
        if (table !== "jobs" || filters.id !== "job" || filters.updated_at !== h.version) return { data: null, error: null };
        h.writes++;
        h.version = "new";
        return { data: { id: filters.id, updated_at: h.version }, error: null };
      },
    };
  },
} }));
vi.mock("@/lib/jobPricingApi", () => ({
  omitPricingFields: () => ({ pickup_city: "Leeds" }), saveJobPricing: h.price, withPricingOne: (row: unknown) => row,
}));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isSuperAdmin: true }) }));
vi.mock("@/features/users/components/ProfilePhotoUpload", () => ({ ProfilePhotoUpload: () => null }));
vi.mock("@/features/users/components/PermissionEditor", () => ({ PermissionEditor: () => null }));
vi.mock("@/features/users/hooks/useUserEditor", () => ({ useUserEditor: () => ({
  user: { org_id: "org", display_name: "Alex Smith", role: "driver", email: "alex@example.test", account_status: "active" },
  detail: {}, selectedRole: "admin", setUserRole: { mutate: h.role }, form: {}, update: {}, suspend: {},
}) }));

beforeEach(() => { h.version = "initial"; h.writes = 0; vi.clearAllMocks(); });

it("only writes pricing for the winning edit when two requests share a version", async () => {
  const update = () => updateJob("job", { pickup_city: "Leeds" }, "initial");
  const results = await Promise.allSettled([update(), update()]);
  expect(results.map(r => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  const rejected = results.find(r => r.status === "rejected");
  if (rejected?.status === "rejected") expect(rejected.reason).toBeInstanceOf(BookingConflict);
  expect(h.writes).toBe(1);
  expect(h.price).toHaveBeenCalledTimes(1);
});
it("blocks an edit without a loaded version", async () => {
  await expect(updateJob("job", { pickup_city: "Leeds" }, null)).rejects.toBeInstanceOf(BookingConflict);
  expect(h.price).not.toHaveBeenCalled();
});
it("sends a missing collection date directly to the collection section", () => {
  const focus = vi.fn();
  render(<BookingGaps errors={{ job_date:"Add date", delivery_city:"Enter town" }} focus={focus}/>);
  fireEvent.click(screen.getByText("Add date"));
  expect(focus).toHaveBeenCalledWith("pickup", { job_date:"Add date" });
});
it("shows changed time and driver without showing unchanged dates", () => {
  render(<ScheduleChanges original={{ job_date:"2026-12-27", pickup_time_from:"11:30:00", earliest_delivery_date:null, driver_id:"a", driver_name:"First" }}
    values={{ job_date:"2026-12-27", pickup_time_from:"12:30" }} driver="b" name="Second" />);
  const panel = screen.getByRole("region", { name: "Schedule changes" });
  expect(panel).toHaveTextContent("11:30 → 12:30");
  expect(panel).toHaveTextContent("First → Second");
  expect(panel).not.toHaveTextContent("Collection date");
});
it("reviews the selected user and organisation before applying a role", async () => {
  render(<QueryClientProvider client={new QueryClient()}><UserDetailEditor userId="alex" onBack={vi.fn()} /></QueryClientProvider>);
  await screen.findByText("Test Fleet");
  const apply = screen.getByText("Apply Role");
  fireEvent.click(apply);
  const dialog = screen.getByRole("alertdialog");
  expect(dialog).toHaveTextContent("Alex Smith");
  expect(dialog).toHaveTextContent("Test Fleet");
  expect(dialog).toHaveTextContent("driver to admin");
  fireEvent.click(within(dialog).getByText("Cancel"));
  expect(h.role).not.toHaveBeenCalled();
  fireEvent.click(apply);
  fireEvent.click(screen.getByText("Apply role change"));
  expect(h.role).toHaveBeenCalledWith({ userId:"alex", role:"admin" });
});
