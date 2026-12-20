import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, fireEvent } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AssignDriverModal } from "@/features/control/components/AssignDriverModal";

vi.mock("@/lib/featureFlags", () => ({ isFeatureEnabled: async () => false }));
vi.mock("@/lib/pushApi", () => ({ notifyJobAssigned: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({
    select() { return this; },
    eq() { return this; },
    is() { return this; },
    order() { return this; },
    in: async () => ({ data: [] }),
    limit: async () => ({ data: [{ id: "d1", user_id: "u1", full_name: "Test Driver" }] }),
  }) }
}));

it("keeps assignment buttons out of form submission and shows empty results only after loading", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>
    <AssignDriverModal open onOpenChange={vi.fn()} jobId="job" jobRef="AX1" currentDriverId="d1" />
  </QueryClientProvider>);
  expect(screen.queryByText("No active drivers found.")).toBeNull();
  const driver = await screen.findByRole("button", { name: /Test Driver/ });
  expect(driver).toHaveAttribute("type", "button");
  expect(driver).toHaveTextContent("Current");
  fireEvent.change(screen.getByPlaceholderText("Search drivers…"), { target: { value: "missing" } });
  expect(screen.getByText("No active drivers found.")).toBeInTheDocument();
  expect(driver).not.toBeInTheDocument();
});
