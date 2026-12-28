import { act, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResumeStaffPage } from "@/components/ResumeStaffPage";
import { markActiveInspection } from "@/lib/activeInspection";
import { readStaffPage, rememberStaffPage, STAFF_PAGE_MAX_AGE_MS } from "@/lib/lastStaffPage";

const auth = vi.hoisted(() => ({ authLoading: false, isAdmin: true, user: null as { id: string; accountStatus?: string } | null }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => auth }));

const EARNINGS = "/control/driver-pay?org=o1&section=earnings";
const realMatchMedia = window.matchMedia;
function device(touch: boolean) {
  window.matchMedia = ((query: string) => ({ ...realMatchMedia(query), matches: touch && query === "(pointer: coarse)" })) as typeof window.matchMedia;
}
function Where() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return <><p data-testid="where">{pathname + search}</p><Link to="/">Home</Link><Link to="/jobs/1">Job</Link><button onClick={() => navigate(-1)}>Back</button></>;
}
const app = (start: string) => <MemoryRouter initialEntries={[start]}><ResumeStaffPage /><Routes><Route path="*" element={<Where />} /></Routes></MemoryRouter>;
const where = () => screen.getByTestId("where").textContent;

beforeEach(() => {
  localStorage.clear();
  Object.assign(auth, { authLoading: false, isAdmin: true, user: { id: "u1", accountStatus: "active" } });
  device(true);
});
afterEach(() => { window.matchMedia = realMatchMedia; vi.useRealTimers(); });

describe("the saved Command Center page", () => {
  it("is only for the same person, and only for two hours", () => {
    rememberStaffPage(EARNINGS, "u1", 1_000);
    expect(readStaffPage("u1", 1_000 + STAFF_PAGE_MAX_AGE_MS)).toBe(EARNINGS);
    expect(readStaffPage("u1", 1_001 + STAFF_PAGE_MAX_AGE_MS)).toBeNull();
    expect(readStaffPage("u1", 999)).toBeNull();
    expect(readStaffPage("u2", 2_000)).toBeNull();
    expect(readStaffPage(null, 2_000)).toBeNull();
  });
  it("is never anything but a Command Center page", () => {
    for (const page of ["/", "/jobs/1", "/controls", "https://evil.test/control", "//evil.test/control"]) {
      rememberStaffPage(page, "u1");
      expect(readStaffPage("u1")).toBeNull();
      localStorage.setItem("axentra.lastStaffPage.v1", JSON.stringify({ page, userId: "u1", at: Date.now() }));
      expect(readStaffPage("u1")).toBeNull();
    }
    localStorage.setItem("axentra.lastStaffPage.v1", "not json");
    expect(readStaffPage("u1")).toBeNull();
  });
});

describe("reopening the app after the phone closed it", () => {
  it("returns to the page that was open, and Back then goes home and stays there", () => {
    const first = render(app(EARNINGS));
    first.unmount();
    render(app("/"));
    expect(where()).toBe(EARNINGS);
    fireEvent.click(screen.getByText("Back"));
    expect(where()).toBe("/");
  });
  it("opens the home page when the person had gone home, or on to another page", () => {
    for (const next of ["Home", "Job"]) {
      const first = render(app(EARNINGS));
      fireEvent.click(screen.getByText(next));
      first.unmount();
      const again = render(app("/"));
      expect(where()).toBe("/");
      again.unmount();
    }
  });
  it("never moves someone who opened a page of their own", () => {
    rememberStaffPage(EARNINGS, "u1");
    render(app("/jobs/1"));
    expect(where()).toBe("/jobs/1");
  });
  it("leaves computers, other people and signed-out starts on the home page", () => {
    for (const change of [() => device(false), () => { auth.user = { id: "u2" }; }, () => { auth.user = null; auth.isAdmin = false; }]) {
      device(true); auth.user = { id: "u1" }; auth.isAdmin = true;
      rememberStaffPage(EARNINGS, "u1");
      change();
      const view = render(app("/"));
      expect(where()).toBe("/");
      view.unmount();
    }
  });
  it("lets an interrupted inspection go first", () => {
    rememberStaffPage(EARNINGS, "u1");
    markActiveInspection("/inspection/j1/pickup", "u1");
    render(app("/"));
    expect(where()).toBe("/");
  });
  it("waits for sign-in, and keeps the page through a weak signal", () => {
    rememberStaffPage(EARNINGS, "u1");
    Object.assign(auth, { authLoading: true, isAdmin: false, user: null });
    const view = render(app("/"));
    expect(where()).toBe("/");
    Object.assign(auth, { authLoading: false, user: { id: "u1", accountStatus: "unconfirmed" } });
    view.rerender(app("/"));
    expect(where()).toBe(EARNINGS);
    expect(readStaffPage("u1")).toBe(EARNINGS);
  });
  it("never saves a page for someone who isn't staff", () => {
    auth.isAdmin = false;
    render(app(EARNINGS));
    expect(readStaffPage("u1")).toBeNull();
  });
  it("counts the time from when they left the app, not from when the page opened", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    render(app(EARNINGS));
    vi.setSystemTime(Date.now() + STAFF_PAGE_MAX_AGE_MS + 60_000);
    expect(readStaffPage("u1")).toBeNull();
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    hidden.mockRestore();
    expect(readStaffPage("u1")).toBe(EARNINGS);
  });
});
