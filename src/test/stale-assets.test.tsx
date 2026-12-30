// @vitest-environment jsdom
import { logClientEvent } from "@/lib/logger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { claimAutoRecovery, isPageInsteadOfAsset, isStaleAssetError } from "@/lib/staleAssets";
import * as stale from "@/lib/staleAssets";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";

vi.mock("@/lib/logger", () => ({ logClientEvent: vi.fn() }));
vi.mock("@/lib/staleAssets", async (orig) => ({ ...(await orig<typeof stale>()), recoverFromStaleAssets: vi.fn(async () => {}) }));

const MIME = "'text/html' is not a valid JavaScript MIME type.";
const Broken = ({ message }: { message: string }): JSX.Element => { throw new Error(message); };
const show = (message: string) => render(<AppErrorBoundary><Broken message={message} /></AppErrorBoundary>);

describe("screens that can't load after a release", () => {
  beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks(); window.history.replaceState(null, "", "/jobs"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());

  it("recognises each browser's wording and nothing else", () => {
    for (const m of [MIME, "Failed to fetch dynamically imported module: https://x/a.js", "error loading dynamically imported module", "Importing a module script failed."]) expect(isStaleAssetError(m)).toBe(true);
    for (const m of ["Failed to fetch", "x is undefined", undefined]) expect(isStaleAssetError(m)).toBe(false);
  });

  it("refuses a web page in place of a script or stylesheet", () => {
    expect(isPageInsteadOfAsset("https://x/assets/a.js", "text/html; charset=utf-8")).toBe(true);
    expect(isPageInsteadOfAsset("https://x/assets/a.css?v=1", "text/html")).toBe(true);
    expect(isPageInsteadOfAsset("https://x/assets/a.js", "application/javascript")).toBe(false);
    expect(isPageInsteadOfAsset("https://x/index.html", "text/html")).toBe(false);
  });

  it("recovers by itself once, then offers a button instead of looping", () => {
    const first = show(MIME);
    expect(stale.recoverFromStaleAssets).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Updating Axentra…")).toBeTruthy();
    first.unmount();
    show(MIME);
    expect(stale.recoverFromStaleAssets).toHaveBeenCalledTimes(1);
    screen.getByRole("button", { name: "Update" }).click();
    expect(stale.recoverFromStaleAssets).toHaveBeenCalledTimes(2);
  });

  it("never reloads by itself during an inspection or offline", () => {
    expect(claimAutoRecovery("/inspection/j1/pickup")).toBe(false);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(claimAutoRecovery("/jobs")).toBe(false);
  });

  it("leaves other errors on the normal error screen", () => {
    show("x is undefined");
    expect(stale.recoverFromStaleAssets).not.toHaveBeenCalled();
    expect(screen.getByText("Something went wrong")).toBeTruthy();
  });
});

it("records plain-text rendering failures without requiring an Error stack", () => {
  const boundary = new AppErrorBoundary({ children: null });
  const state = AppErrorBoundary.getDerivedStateFromError("Could not display job");
  expect(state).toMatchObject({ hasError: true, message: "Could not display job" });
  boundary.componentDidCatch("Could not display job", { componentStack: null });
  expect(logClientEvent).toHaveBeenCalledWith("error_boundary_caught", "error", expect.objectContaining({
    message: "Could not display job", context: { stack: undefined, componentStack: undefined },
  }));
});
