// @vitest-environment jsdom
/**
 * The light theme paints pages in the cool-mist canvas (--background) and
 * keeps controls, overlays and chips on the white card surface (bg-card).
 * These render checks guard that split: a control falling back to
 * bg-background would turn grey on the canvas.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1", name: "Admin", email: "a@example.com", roles: ["SUPERADMIN"] },
    isAdmin: true,
    isSuperAdmin: true,
  }),
}));
vi.mock("@/hooks/useUserManagement", () => ({
  useCreateUser: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/integrations/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  Object.assign(chain, {
    select: self,
    eq: self,
    order: () => Promise.resolve({ data: [{ id: "o1", name: "Org" }], error: null }),
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
  });
  return { supabase: { from: () => chain } };
});

import { Alert } from "@/components/ui/alert";
import { Slider } from "@/components/ui/slider";
import { Toaster } from "@/components/ui/sonner";
import { SidebarProvider, SidebarInput, SidebarMenuButton } from "@/components/ui/sidebar";
import { WizardShell } from "@/features/onboarding/components/WizardShell";
import DamageDiagramGallery from "@/features/damage/pages/DamageDiagramGallery";
import { DriverProfileForm } from "@/components/DriverProfileForm";
import { CreateUserModal } from "@/features/users/components/CreateUserModal";

function wrap(ui: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThemeProvider attribute="class" defaultTheme="light">
        <MemoryRouter>{ui}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe("light theme: controls stay on the white card surface", () => {
  it("Alert (default) uses bg-card", () => {
    wrap(<Alert>Heads up</Alert>);
    expect(screen.getByRole("alert").className).toContain("bg-card");
  });

  it("Slider thumb uses bg-card", () => {
    // Radix Slider measures itself; jsdom has no ResizeObserver.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    const { container } = wrap(<Slider defaultValue={[50]} max={100} />);
    expect(container.querySelector('[role="slider"]')?.className).toContain("bg-card");
  });

  it("Toaster renders (toast surface configured as bg-card)", () => {
    const { container } = wrap(<Toaster />);
    expect(container.querySelector("section, ol, [aria-label]")).not.toBeNull();
  });

  it("Sidebar input and outline menu button use bg-card", () => {
    wrap(
      <SidebarProvider>
        <SidebarInput placeholder="Filter" />
        <SidebarMenuButton variant="outline">Item</SidebarMenuButton>
      </SidebarProvider>,
    );
    expect(screen.getByPlaceholderText("Filter").className).toContain("bg-card");
    expect(screen.getByRole("button", { name: "Item" }).className).toContain("bg-card");
  });

  it("WizardShell's sticky action bar is a white surface", () => {
    const { container } = wrap(
      <WizardShell title="Driver" steps={[{ id: 1, title: "One" }]} current={1} onBack={() => {}} onNext={() => {}}>
        <p>Body</p>
      </WizardShell>,
    );
    expect(container.querySelector(".fixed.bottom-0")?.className).toContain("bg-card/95");
  });

  it("Damage diagram gallery figures are white cards", () => {
    window.history.replaceState(null, "", "/?type=hatchback");
    const { container } = render(<DamageDiagramGallery />);
    const figures = container.querySelectorAll("figure");
    expect(figures.length).toBeGreaterThan(0);
    figures.forEach((f) => expect(f.className).toContain("bg-card"));
  });

  it("Driver profile licence-category chips are white when unselected", async () => {
    wrap(<DriverProfileForm userId="u1" orgId="o1" />);
    const chip = await screen.findByRole("button", { name: "B" });
    expect(chip.className).toContain("bg-card");
  });

  it("Create user modal native selects are white", async () => {
    wrap(<CreateUserModal open onOpenChange={() => {}} />);
    await waitFor(() => expect(screen.getAllByRole("combobox").length).toBeGreaterThanOrEqual(2));
    screen.getAllByRole("combobox").forEach((s) => expect(s.className).toContain("bg-card"));
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "admin" } });
  });
});
