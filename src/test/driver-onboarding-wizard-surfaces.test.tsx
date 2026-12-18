// @vitest-environment jsdom
/**
 * Driver onboarding wizard on the light canvas: unselected chips and native
 * selects stay on the white card surface across the Compliance, Operations
 * and Finance steps.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/features/onboarding/components/DocumentsUploader", () => ({ DocumentsUploader: () => null }));

const driverRow = {
  id: "dp1",
  full_name: "Test Driver",
  phone: "07700900000",
  licence_number: "TEST123",
  licence_expiry: "2030-01-01",
  right_to_work: "british_citizen",
  licence_categories: ["B"],
  preferred_regions: [],
  unavailable_regions: [],
};

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () =>
            Promise.resolve({ data: table === "user_profiles" ? { org_id: "org1" } : driverRow, error: null }),
        }),
      }),
      upsert: () => ({
        select: () => ({ single: () => Promise.resolve({ data: { id: "dp1" }, error: null }) }),
      }),
    }),
  },
}));

import DriverOnboardingWizard from "@/features/onboarding/pages/DriverOnboardingWizard";

async function next() {
  fireEvent.click(screen.getByRole("button", { name: /next/i }));
}

describe("DriverOnboardingWizard surfaces", () => {
  it("keeps chips and selects white on the compliance, operations and finance steps", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/drivers/u1/complete"]}>
        <Routes>
          <Route path="/admin/drivers/:userId/complete" element={<DriverOnboardingWizard />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByDisplayValue("Test Driver");
    await next();

    // Step 2 — Compliance: unselected licence chip + native selects.
    const unselected = await screen.findByRole("button", { name: "C1" });
    expect(unselected.className).toContain("bg-card");
    expect(screen.getByRole("button", { name: "B" }).className).toContain("bg-primary");
    screen.getAllByRole("combobox").forEach((s) => expect(s.className).toContain("bg-card"));
    await next();

    // Step 3 — Operations: region chips.
    const regions = await screen.findAllByRole("button", { name: "London" });
    regions.forEach((r) => expect(r.className).toContain("bg-card"));
    await next();

    // Step 4 — Finance: payout terms select.
    await screen.findByRole("option", { name: "Fortnightly" });
    screen.getAllByRole("combobox").forEach((s) => expect(s.className).toContain("bg-card"));
  });
});
