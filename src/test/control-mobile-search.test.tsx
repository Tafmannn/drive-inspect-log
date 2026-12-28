import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ControlTopbar } from "@/features/control/components/ControlTopbar";

const search = vi.hoisted(() => ({ visible: vi.fn(), failure: false }));
vi.mock("@/components/BrandHeader", () => ({ BrandHeader: () => null }));
vi.mock("@/components/Breadcrumbs", () => ({ Breadcrumbs: () => null }));
vi.mock("@/features/control/components/NotificationsPopover", () => ({ NotificationsPopover: () => null }));
vi.mock("@/features/control/hooks/useControlNavigation", () => ({ useControlNavigation: () => [] }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({
    select() { return this; },
    eq(key: string, value: boolean) { search.visible(key, value); return this; },
    or() { return this; },
    limit: async () => ({ data: [{ id: "job", vehicle_reg: "AB71 ABC" }], error: search.failure ? new Error("offline") : null }),
  }) },
}));

it.each([true, false])("filters hidden jobs and distinguishes search failure (%s) from an empty list", async failure => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  search.failure = failure;
  try {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter><ControlTopbar /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Search jobs and pages" }));
    fireEvent.change(await screen.findByPlaceholderText(/Search pages/), { target: { value: "AB71" } });
    expect(await screen.findByText(failure ? "Job search unavailable." : "AB71 ABC")).toBeTruthy();
    expect(search.visible).toHaveBeenCalledWith("is_hidden", false);
  } finally {
    HTMLElement.prototype.scrollIntoView = scroll;
    vi.unstubAllGlobals();
  }
});
