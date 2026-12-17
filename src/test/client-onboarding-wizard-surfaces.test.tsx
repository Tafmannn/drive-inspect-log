// @vitest-environment jsdom
/**
 * Client onboarding wizard on the light canvas: native selects stay on the
 * white card surface on the Company and Commercial steps.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/features/onboarding/components/DocumentsUploader", () => ({ DocumentsUploader: () => null }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () =>
            Promise.resolve({
              data: { id: "c1", org_id: "org1", name: "Acme Motors", company: "Acme Motors", billing_email: "ap@example.com", payment_terms: "Net 30" },
              error: null,
            }),
        }),
      }),
      update: () => ({ eq: () => Promise.resolve({ error: null }) }),
    }),
  },
}));

import ClientOnboardingWizard from "@/features/onboarding/pages/ClientOnboardingWizard";

describe("ClientOnboardingWizard surfaces", () => {
  it("keeps native selects white on the company and commercial steps", async () => {
    render(
      <MemoryRouter initialEntries={["/control/clients/c1/complete"]}>
        <Routes>
          <Route path="/control/clients/:clientId/complete" element={<ClientOnboardingWizard />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByDisplayValue("Acme Motors");
    screen.getAllByRole("combobox").forEach((s) => expect(s.className).toContain("bg-card"));

    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    await screen.findByRole("option", { name: "Net 60" });
    const selects = screen.getAllByRole("combobox");
    expect(selects.length).toBeGreaterThanOrEqual(2);
    selects.forEach((s) => expect(s.className).toContain("bg-card"));
  });
});
