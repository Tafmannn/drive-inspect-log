/** Back in Driver Pay: one step at a time, to the same section, dates and filters. */
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, Link, RouterProvider, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { PayJobLink } from "@/features/driver-pay/components/PayJobLink";
import { usePayMemory } from "@/features/driver-pay/usePayMemory";
import { usePayPlace } from "@/features/driver-pay/usePayPlace";
import { useSafeBack } from "@/hooks/useSafeBack";
import { childLink } from "@/lib/navigationUtils";

function Pay() {
  const { tab, setTab, setFrom } = usePayPlace(), [filter, setFilter] = usePayMemory("filter", "All");
  return <><h1>{tab}</h1><output>{filter}</output><button onClick={() => setTab("Earnings")}>Earnings</button><button onClick={() => setFrom("2026-12-01")}>From</button>
    <button onClick={() => setFilter("Planned")}>Planned</button><PayJobLink job="j1">Job</PayJobLink></>;
}
function Job() {
  const [params] = useSearchParams(), { pathname, search } = useLocation(), navigate = useNavigate(), back = useSafeBack("/jobs", params);
  const pod = childLink("/jobs/j1/pod", params, pathname + search);
  return <><h1>Job</h1><button onClick={back}>Back</button><button onClick={() => navigate(pod.to, { state: pod.state })}>POD</button></>;
}
function Pod() { const [params] = useSearchParams(), back = useSafeBack("/jobs/j1", params); return <><h1>POD</h1><button onClick={back}>Back</button></>; }

function open(start: string) {
  const router = createMemoryRouter([{ path: "/control/driver-pay", element: <Pay /> }, { path: "/jobs/:id", element: <Job /> }, { path: "/jobs/:id/pod", element: <Pod /> }, { path: "/", element: <Link to="/control/driver-pay">Open pay</Link> }], { initialEntries: [start] });
  render(<RouterProvider router={router} />);
  return { at: () => router.state.location.pathname + router.state.location.search, back: () => router.navigate(-1) };
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const heading = (name: string) => screen.findByRole("heading", { name });

describe("Back in Driver Pay", () => {
  it("goes POD to job to the same section, organisation, dates and filter", async () => {
    window.history.pushState({}, ""); window.history.pushState({}, "");
    const page = open("/control/driver-pay?org=org-2");
    click("Earnings"); await heading("Earnings"); click("From"); click("Planned");
    const place = page.at();
    expect(place).toBe("/control/driver-pay?org=org-2&section=earnings&from=2026-12-01");
    fireEvent.click(screen.getByRole("link", { name: "Job" })); await heading("Job");
    click("POD"); await heading("POD");
    click("Back"); await heading("Job");
    click("Back"); await heading("Earnings");
    expect(page.at()).toBe(place);
    expect(screen.getByRole("status")).toHaveTextContent("Planned");
    // The page before that section is next, not the job again.
    await page.back(); await heading("Overview");
    expect(page.at()).toBe("/control/driver-pay?org=org-2");
  });
  it("still returns to the right section from a link opened on its own", async () => {
    const page = open(`/jobs/j1?from=${encodeURIComponent("/control/driver-pay?section=earnings")}`);
    click("POD"); await heading("POD"); click("Back"); await heading("Job"); click("Back"); await heading("Earnings");
    expect(page.at()).toBe("/control/driver-pay?section=earnings");
  });
  it("leaves pages opened from elsewhere as they were", () => {
    expect(childLink("/jobs/j1/pod", new URLSearchParams("from=/control/jobs"), "/jobs/j1?from=/control/jobs")).toEqual({ to: "/jobs/j1/pod?from=%2Fcontrol%2Fjobs" });
    expect(childLink("/jobs/j1/pod", new URLSearchParams(), "/jobs/j1")).toEqual({ to: "/jobs/j1/pod" });
  });
});
