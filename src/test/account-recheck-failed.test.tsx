/**
 * The account is read again each time someone comes back to the app. When that read
 * fails, the last confirmed role and status must stand: an admin used to be dropped
 * to a driver and moved off their page, and a suspended person stopped being blocked.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";

type Listener = (event: string, session: Session | null) => void;
const server = vi.hoisted(() => ({
  row: { data: null, error: null } as { data: unknown; error: { message: string } | null },
  session: null as unknown, listener: undefined as unknown, wait: undefined as Promise<void> | undefined,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { const answer = server.row; await server.wait; return answer; } }) }) }),
    auth: {
      onAuthStateChange: (listener: unknown) => { server.listener = listener; return { data: { subscription: { unsubscribe: () => {} } } }; },
      getSession: async () => ({ data: { session: server.session }, error: null }),
      signOut: async () => ({ error: null }),
    },
  },
}));
// The driver's own check has its own tests.
vi.mock("@/hooks/useDriverGate", () => ({ useDriverGate: () => ({ status: "active", isDriverOnly: true, recheck: () => {}, checking: false }) }));

const drain = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/lib/submitQueue", async (original) => ({ ...(await original<object>()), drainSubmitQueue: drain, installSubmitQueueDrainer: () => () => {} }));
vi.mock("@/lib/retryOrchestrator", async (original) => ({ ...(await original<object>()), triggerRetry: async () => {}, installRetryTriggers: () => () => {} }));
vi.mock("@/lib/evidence/queueRuntime", async (original) => ({ ...(await original<object>()), drainEvidenceQueue: async () => {}, installEvidenceDrainTriggers: () => () => {} }));

import { BackgroundUploader, ProtectedRoute } from "@/App";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { ControlRoute } from "@/features/control/guards/ControlRoute";
import { PortalRoute } from "@/features/portal/components/PortalRoute";

const person = (id: string) => ({ access_token: "t", user: { id, email: `${id}@example.test`, user_metadata: {} } }) as unknown as Session;
const account = (role: string, status = "active") => ({ data: { role, account_status: status, display_name: "Sample Person" }, error: null });
const lost = { data: null, error: { message: "TypeError: Failed to fetch" } };

function Where() {
  const { user, logout } = useAuth(), { pathname } = useLocation();
  return <><p data-testid="where">{pathname}</p><p data-testid="roles">{user?.roles.join(" ") ?? "nobody"}</p><button onClick={() => void logout()}>Leave</button></>;
}
const open = (path: string) => render(
  <AuthProvider><MemoryRouter initialEntries={[path]}><Where />
    <Routes>
      <Route path="/login" element={<p>Login page</p>} />
      <Route path="/portal" element={<PortalRoute><p>Client page</p></PortalRoute>} />
      <Route path="/control" element={<ControlRoute><input aria-label="Admin note" /></ControlRoute>} />
      <Route path="/platform" element={<ControlRoute requiredRole="SUPERADMIN"><p>Platform page</p></ControlRoute>} />
      <Route path="/" element={<ProtectedRoute><p>Home page</p></ProtectedRoute>} />
    </Routes>
  </MemoryRouter></AuthProvider>,
);
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
/** What Supabase tells the app when someone comes back to it. */
const comeBack = async (session = server.session as Session | null) => {
  act(() => (server.listener as Listener)("SIGNED_IN", session));
  await settle();
};

beforeEach(() => { server.session = person("a1"); server.wait = undefined; });

describe("when a later check fails", () => {
  it("leaves an admin on their page with what they typed", async () => {
    server.row = account("admin");
    open("/control");
    fireEvent.change(await screen.findByLabelText("Admin note"), { target: { value: "Call the client" } });
    server.row = lost;
    await comeBack();
    expect(screen.getByLabelText("Admin note")).toHaveValue("Call the client");
    expect(screen.getByTestId("where")).toHaveTextContent("/control");
  });

  it("keeps a super admin on a super admin page", async () => {
    server.row = account("super_admin");
    open("/platform");
    await screen.findByText("Platform page");
    server.row = lost;
    await comeBack();
    expect(screen.getByText("Platform page")).toBeInTheDocument();
  });

  it("keeps a client in the client portal", async () => {
    server.row = account("client");
    open("/portal");
    await screen.findByText("Client page");
    server.row = lost;
    await comeBack();
    expect(screen.getByText("Client page")).toBeInTheDocument();
  });

  it("keeps a suspended person blocked", async () => {
    server.row = account("admin", "suspended");
    open("/control");
    await screen.findByText("Account Suspended");
    server.row = lost;
    await comeBack();
    expect(screen.getByText("Account Suspended")).toBeInTheDocument();
  });

  it("still takes admin access away at the next check that succeeds", async () => {
    server.row = account("admin");
    open("/control");
    await screen.findByLabelText("Admin note");
    server.row = lost;
    await comeBack();
    server.row = account("driver");
    await comeBack();
    expect(screen.getByTestId("roles")).toHaveTextContent(/^DRIVER$/);
    expect(screen.queryByLabelText("Admin note")).toBeNull();
  });

  it("never passes one person's access to the next", async () => {
    server.row = account("super_admin");
    open("/platform");
    await screen.findByText("Platform page");
    server.row = lost;
    server.session = person("b2");
    await comeBack();
    expect(screen.getByTestId("roles")).toHaveTextContent(/^DRIVER$/);
    expect(screen.queryByText("Platform page")).toBeNull();
  });
});

describe("when nothing has been confirmed yet", () => {
  it.each([["/control", "Admin note", "admin"], ["/portal", "Client page", "client"], ["/", "Home page", "driver"]])(
    "%s says the check failed, grants nothing, and Try again opens the same page", async (path, page, role) => {
      const shown = () => screen.queryByText(page) ?? screen.queryByLabelText(page);
      server.row = lost;
      open(path);
      expect(await screen.findByText("Couldn't Check Your Account")).toBeInTheDocument();
      expect(shown()).toBeNull();
      expect(screen.queryByText("Driver App")).toBeNull();
      expect(screen.getByTestId("roles")).toHaveTextContent(/^DRIVER$/);
      server.row = account(role);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(shown()).toBeInTheDocument());
      expect(screen.getByTestId("where")).toHaveTextContent(path);
    });

  it("stays signed out when a slow check finishes after signing out", async () => {
    server.row = lost;
    open("/control");
    await screen.findByText("Couldn't Check Your Account");
    let finish = () => {};
    server.wait = new Promise<void>((done) => { finish = done; });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(await screen.findByText("Login page")).toBeInTheDocument();
    finish();
    await settle();
    expect(screen.getByTestId("roles")).toHaveTextContent("nobody");
    expect(screen.getByText("Login page")).toBeInTheDocument();
  });
});

it("holds saved inspections back until the account is confirmed, then sends them", async () => {
  drain.mockClear();
  server.row = lost;
  render(<AuthProvider><BackgroundUploader /></AuthProvider>);
  await settle();
  expect(drain).not.toHaveBeenCalled();
  server.row = account("driver");
  await comeBack();
  expect(drain).toHaveBeenCalled();
});

it("treats someone with no account row as before: a driver, not a failed check", async () => {
  server.row = { data: null, error: null };
  open("/");
  expect(await screen.findByText("Home page")).toBeInTheDocument();
  expect(screen.getByTestId("roles")).toHaveTextContent(/^DRIVER$/);
});
