import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { waitFor, render, screen, fireEvent } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AssignDriverModal } from "@/features/control/components/AssignDriverModal";

const state = vi.hoisted(() => ({ notify: vi.fn(), check: vi.fn(), failChecks: false, maps: false, route: vi.fn(), changed: false }));
vi.mock("@/lib/featureFlags", () => ({ isFeatureEnabled: async () => state.maps }));
vi.mock("@/lib/mapsApi", () => ({ calculateRoute: state.route }));
vi.mock("@/lib/pushApi", () => ({ notifyJobAssigned: state.notify }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: (table: string) => ({
    select() { return this; },
    eq() { return this; },
    is(key: string, value: unknown) { if (table === "jobs") state.check(key, value); return this; },
    update() { return this; },
    maybeSingle: async () => ({ data: state.changed ? { id: "job", pickup_postcode: "LS1" } : null, error: null }),
    order() { return this; },
    in() { return this; },
    range: async () => table === "driver_onboarding" ? { count: 0, data: [], error: state.failChecks ? new Error("offline") : null } : ({ count: 1, data: [{ id: "d1", user_id: "u1", full_name: "Test Driver", home_postcode: "YO1" }] }),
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

it("avoids a notification if another controller has already assigned the job", async () => {
  const close = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>
    <AssignDriverModal open onOpenChange={close} jobId="job" jobRef="AX1" currentDriverId={null} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: /Test Driver/ }));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(state.check).toHaveBeenCalledWith("driver_id", null);
  expect(state.notify).not.toHaveBeenCalled();
});

it("withholds the picker when onboarding cannot be verified", async () => {
  state.failChecks = true;
  try {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <AssignDriverModal open onOpenChange={vi.fn()} jobId="job" jobRef="AX1" />
    </QueryClientProvider>);
    expect(await screen.findByText("Unable to load driver checks")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Test Driver/ })).toBeNull();
  } finally {
    state.failChecks = false;
  }
});

it("ranks the driver and notifies once after a successful change", async () => {
  state.changed = true;
  state.maps = true;
  state.route.mockResolvedValue({ valid: true, distanceMiles: 27 });
  state.notify.mockClear();
  try {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <AssignDriverModal open onOpenChange={vi.fn()} jobId="job" jobRef="AX1" currentDriverId="d0" />
    </QueryClientProvider>);
    await waitFor(() => expect(state.route).toHaveBeenCalledWith("YO1", "LS1"));
    fireEvent.click(await screen.findByRole("button", { name: /Test Driver/ }));
    await waitFor(() => expect(state.notify).toHaveBeenCalledTimes(1));
    expect(state.notify).toHaveBeenCalledWith("job");
  } finally {
    state.changed = false;
    state.maps = false;
    state.notify.mockClear();
  }
});
