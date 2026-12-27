/**
 * A failed account check is not an answer. A weak signal used to read as "this
 * driver has no profile", which replaced an open inspection with "Account Being
 * Set Up". Access that really was removed must still block.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Answer = { data: unknown; error: { message: string; code?: string } | null };
const lost: Answer = { data: null, error: { message: "TypeError: Failed to fetch", code: "" } };
const none: Answer = { data: null, error: null };
const server = vi.hoisted(() => ({ profile: null as unknown, linked: null as unknown, byEmail: null as unknown }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        eq: (column: string) => ({
          maybeSingle: async () =>
            table === "driver_profiles" ? server.profile : column === "email" ? server.byEmail : server.linked,
        }),
      }),
    }),
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }), getSession: async () => ({ data: { session: null } }) },
  },
}));
vi.mock("@/context/AuthContext", async () => ({
  ...(await vi.importActual<typeof import("@/context/AuthContext")>("@/context/AuthContext")),
  useAuth: () => ({
    authEnabled: true, authLoading: false, isAdmin: false, isSuperAdmin: false, logout: vi.fn(),
    user: { id: "u1", name: "Sample Driver", email: "sample@example.test", roles: ["DRIVER"], status: "active", accountStatus: "active" },
  }),
}));

import { ProtectedRoute } from "@/App";

let client: QueryClient;
const profile: Answer = { data: { id: "dp1" }, error: null };
const open = () =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><ProtectedRoute><input aria-label="Odometer reading" /></ProtectedRoute></MemoryRouter>
    </QueryClientProvider>,
  );
/** What happens when the driver comes back to the app and the check runs again. */
const checkAgain = () => act(async () => {
  await client.refetchQueries({ queryKey: ["driver-gate"] });
  // The screen hears about the result a tick later; without this the test looks too early.
  await new Promise((done) => setTimeout(done, 20));
});

beforeEach(() => {
  // The app's own defaults: a failed query is retried unless the query says otherwise.
  client = new QueryClient({ defaultOptions: { queries: { retry: 2 } } });
  Object.assign(server, { profile, linked: none, byEmail: none });
});

describe("a driver whose account check fails", () => {
  it.each([
    ["the driver profile", { profile: lost }],
    ["the onboarding record", { linked: lost }],
    ["the onboarding record by email", { byEmail: lost }],
  ])("keeps the open inspection, and what was typed, when %s can't be read", async (_, failure) => {
    open();
    fireEvent.change(await screen.findByLabelText("Odometer reading"), { target: { value: "48123" } });
    Object.assign(server, failure);
    await checkAgain();
    expect(screen.getByLabelText("Odometer reading")).toHaveValue("48123");
    expect(screen.queryByText("Account Being Set Up")).toBeNull();
  });

  it("says it couldn't check, not that the account isn't set up, and Try again opens the app", async () => {
    server.profile = lost;
    open();
    expect(await screen.findByText("Couldn't Check Your Account")).toBeInTheDocument();
    expect(screen.queryByText("Account Being Set Up")).toBeNull();
    expect(screen.queryByLabelText("Odometer reading")).toBeNull();
    server.profile = profile;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Odometer reading")).toBeInTheDocument();
  });

  it("stays on the same screen when trying again fails too", async () => {
    server.profile = lost;
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled());
    expect(screen.getByText("Couldn't Check Your Account")).toBeInTheDocument();
  });
});

describe("a driver who should not have access", () => {
  it("is still blocked when the check succeeds and there is no profile", async () => {
    server.profile = none;
    open();
    expect(await screen.findByText("Account Being Set Up")).toBeInTheDocument();
  });

  it("isn't let in because the read that would have refused them failed", async () => {
    server.linked = lost;
    open();
    expect(await screen.findByText("Couldn't Check Your Account")).toBeInTheDocument();
    expect(screen.queryByLabelText("Odometer reading")).toBeNull();
  });

  it("is blocked by the next check that succeeds, even after one that failed", async () => {
    open();
    await screen.findByLabelText("Odometer reading");
    server.linked = lost;
    await checkAgain();
    server.linked = { data: { status: "rejected" }, error: null };
    await checkAgain();
    expect(await screen.findByText("Account Not Active")).toBeInTheDocument();
    expect(screen.queryByLabelText("Odometer reading")).toBeNull();
  });
});

it("still lets a driver in when two onboarding records match, as before", async () => {
  server.linked = { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" } };
  open();
  expect(await screen.findByLabelText("Odometer reading")).toBeInTheDocument();
});
