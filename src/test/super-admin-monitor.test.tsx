import { expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SuperAdminJobs } from "@/pages/SuperAdminPages";
import { ACTIVE_STATUSES } from "@/lib/statusConfig";

vi.mock("@/components/AppHeader", () => ({ AppHeader: () => null }));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select() { return this; },
      eq() { return this; },
      order() { return this; },
      limit: () => ({ data: [...ACTIVE_STATUSES, "completed", "aborted"].map(status => ({
        id: status, status, external_job_number: "ref-" + status,
        vehicle_reg: "AB12CDE", updated_at: new Date().toISOString(),
      })) }),
    }),
  },
}));

it("keeps collected and in-transit jobs in the same active set as the dashboard", async () => {
  render(<MemoryRouter><SuperAdminJobs /></MemoryRouter>);
  await screen.findByText("ref-completed");
  fireEvent.click(screen.getByRole("button", { name: "Active" }));
  for (const status of [...ACTIVE_STATUSES, "pickup_complete", "in_transit"]) {
    expect(screen.getByText("ref-" + status)).toBeVisible();
  }
  expect(screen.queryByText("ref-completed")).toBeNull();
  expect(screen.queryByText("ref-aborted")).toBeNull();
});
