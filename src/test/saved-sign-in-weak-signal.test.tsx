/**
 * A saved sign-in has to be renewed after about an hour. When there's no signal to
 * renew it, the app used to show the sign-in page and lose the page being opened.
 * These run the real sign-in library; only the network is faked.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const KEY = "sb-localhost-auth-token";
const part = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "");
const person = (id: string) => ({ id, aud: "authenticated", email: `${id}@example.test`, user_metadata: {}, app_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
const signIn = (id: string, secondsLeft: number) => {
  const expires_at = Math.floor(Date.now() / 1000) + secondsLeft;
  return { access_token: `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: id, exp: expires_at })}.sample`, refresh_token: `${id}-refresh`, token_type: "bearer", expires_in: 3600, expires_at, user: person(id) };
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" } });

let signal: "lost" | "hanging" | "refused" | "good";
const reload = vi.fn();
const network = vi.fn(async (input: RequestInfo | URL) => {
  if (signal === "lost") throw new TypeError("Failed to fetch");
  if (signal === "hanging") return new Promise<Response>(() => {});
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/token")) return signal === "refused" ? reply({ code: "refresh_token_not_found", message: "Invalid Refresh Token" }, 400) : reply(signIn("a1", 3600));
  if (url.includes("/user_profiles")) return reply([{ role: "admin", account_status: "active", display_name: "Sample Person" }]);
  return reply({});
});

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** Starts the app from nothing, as opening it does. */
async function open(path = "/control", fresh = true) {
  if (fresh) vi.resetModules();
  const { AuthProvider, useAuth } = await import("@/context/AuthContext");
  const { ControlRoute } = await import("@/features/control/guards/ControlRoute");
  const Where = () => {
    const { logout } = useAuth(), { pathname } = useLocation();
    return <><p data-testid="where">{pathname}</p><button onClick={() => void logout()}>Leave</button></>;
  };
  render(
    <AuthProvider><MemoryRouter initialEntries={[path]}><Where />
      <Routes>
        <Route path="/login" element={<p>Login page</p>} />
        <Route path="/control" element={<ControlRoute><p>Admin page</p></ControlRoute>} />
      </Routes>
    </MemoryRouter></AuthProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("location", { href: "http://localhost/control", origin: "http://localhost", hash: "", search: "", pathname: "/control", reload });
  vi.spyOn(console, "error").mockImplementation(() => {});
  localStorage.setItem(KEY, JSON.stringify(signIn("a1", -3600)));
});
afterEach(async () => {
  cleanup();
  (await import("@/integrations/supabase/client")).supabase.auth.stopAutoRefresh();
  vi.clearAllMocks(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear();
});

it("says the check failed, opens nothing, and carries on at the same page when the signal returns", async () => {
  signal = "lost";
  await open();
  await wait(40_000);
  expect(screen.getByText("Couldn't Check Your Account")).toBeInTheDocument();
  expect(screen.getByText("a1@example.test")).toBeInTheDocument();
  expect(screen.queryByText("Admin page")).toBeNull();
  signal = "good";
  await wait(100_000);
  expect(screen.getByText("Admin page")).toBeInTheDocument();
  expect(screen.getByTestId("where")).toHaveTextContent("/control");
});

it("doesn't leave someone at a spinner when the signal hangs", async () => {
  signal = "hanging";
  await open();
  await wait(9_000);
  expect(screen.getByText("Couldn't Check Your Account")).toBeInTheDocument();
});

it("starts afresh on Try again, because the library won't retry for a minute", async () => {
  signal = "lost";
  await open();
  await wait(40_000);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await wait(100);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("says the check failed when the sign-in library itself breaks", async () => {
  signal = "hanging";
  vi.resetModules();
  const { supabase } = await import("@/integrations/supabase/client");
  vi.spyOn(supabase.auth, "getSession").mockRejectedValue(new Error("unexpected"));
  await open("/control", false);
  await wait(100);
  expect(screen.getByText("Couldn't Check Your Account")).toBeInTheDocument();
});

it("shows the sign-in page when the server refuses the saved sign-in", async () => {
  signal = "refused";
  await open();
  await wait(9_000);
  expect(screen.getByText("Login page")).toBeInTheDocument();
  expect(localStorage.getItem(KEY)).toBeNull();
});

it("shows the sign-in page straight away when nobody is signed in", async () => {
  signal = "hanging";
  localStorage.clear();
  await open();
  await wait(100);
  expect(screen.getByText("Login page")).toBeInTheDocument();
});

it("shows the sign-in page when what was saved can't be read", async () => {
  signal = "lost";
  localStorage.setItem(KEY, "not a sign-in");
  await open();
  await wait(9_000);
  expect(screen.getByText("Login page")).toBeInTheDocument();
});

it.each([["before it could be renewed", -3600, "lost"], ["after a normal start", 3600, "good"]] as const)(
  "keeps someone signed out who signs out with no signal, %s", async (_when, secondsLeft, atStart) => {
    signal = atStart;
    localStorage.setItem(KEY, JSON.stringify(signIn("a1", secondsLeft)));
    await open();
    await wait(1_000);
    signal = "lost";
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await wait(40_000);
    expect(localStorage.getItem(KEY)).toBeNull();
    signal = "good";
    await wait(100_000);
    expect(screen.getByText("Login page")).toBeInTheDocument();
  });
