// Batch 05a: Driver Pay stays off (menu, command palette, route and database)
// until the owner switches it on.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { fireEvent, render, screen, renderHook, waitFor } from "@testing-library/react";

const flag = vi.hoisted(() => ({ on: false, fail: false }));
vi.mock("@/lib/featureFlags", async (orig) => {
  const real = await orig<typeof import("@/lib/featureFlags")>();
  return {
    ...real,
    isFeatureEnabledSync: () => false,
    isFeatureEnabled: async (k: string) => {
      if (flag.fail) throw new Error("offline");
      return k === "DRIVER_PAY_ENABLED" ? flag.on : false;
    },
  };
});
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "u", roles: ["SUPERADMIN"] } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/features/control/components/shared/ControlShell", () => ({
  ControlShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ControlHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("@/features/driver-pay/DriverPayWorkspace", () => ({ DriverPayWorkspace: () => <p>WORKSPACE</p> }));

import { FEATURE_FLAGS } from "@/lib/featureFlags";
import { useControlNavigation } from "@/features/control/hooks/useControlNavigation";
import { DriverPayRoute } from "@/features/driver-pay/DriverPayRoute";

const labels = (groups: ReturnType<typeof useControlNavigation>) => groups.flatMap((g) => g.items.map((i) => i.label));
const root = join(__dirname, "..", "..");

beforeEach(() => {
  flag.on = false;
  flag.fail = false;
});

describe("Driver Pay feature switch", () => {
  it("is an owner switch that asks before changing", () => {
    const def = FEATURE_FLAGS.find((f) => f.key === "DRIVER_PAY_ENABLED");
    expect(def?.risky).toBe(true);
  });

  it("hides the Driver Pay menu item while off, even from a super admin", async () => {
    const { result } = renderHook(() => useControlNavigation());
    await waitFor(() => expect(labels(result.current)).toContain("Finance"));
    expect(labels(result.current)).not.toContain("Driver Pay");
  });

  it("shows the menu item once on", async () => {
    flag.on = true;
    const { result } = renderHook(() => useControlNavigation());
    await waitFor(() => expect(labels(result.current)).toContain("Driver Pay"));
  });

  it("keeps the menu item hidden if the switch can't be read", async () => {
    flag.fail = true;
    flag.on = true;
    const { result } = renderHook(() => useControlNavigation());
    await new Promise((r) => setTimeout(r, 0));
    expect(labels(result.current)).not.toContain("Driver Pay");
  });

  it("route explains it is switched off instead of opening the workspace", async () => {
    render(<DriverPayRoute />);
    expect(await screen.findByText(/Driver Pay is switched off/)).toBeTruthy();
    expect(screen.queryByText("WORKSPACE")).toBeNull();
  });

  it("distinguishes a failed switch read from off and retries without a reload", async () => {
    flag.fail = true;
    render(<DriverPayRoute />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText(/Driver Pay is switched off/)).toBeNull();
    expect(screen.queryByText("WORKSPACE")).toBeNull();
    flag.fail = false;
    flag.on = true;
    fireEvent.click(retry);
    expect(await screen.findByText("WORKSPACE")).toBeTruthy();
  });

  it("route opens the workspace once on", async () => {
    flag.on = true;
    render(<DriverPayRoute />);
    expect(await screen.findByText("WORKSPACE")).toBeTruthy();
  });

  it("App routes through the gate and the palette uses the filtered menu", () => {
    const app = readFileSync(join(root, "src/App.tsx"), "utf8");
    expect(app).toMatch(/path="driver-pay" element=\{<BySize touch=\{<DriverPayRoute \/>\} desktop=\{<DriverPayDesk \/>\} \/>\}/);
    // The desktop page has its own check of the same switch, before anything else is shown.
    const desk = readFileSync(join(root, "src/features/control/desktop/pay/DriverPayDesk.tsx"), "utf8");
    expect(desk).toMatch(/useFeatureFlag\("DRIVER_PAY_ENABLED"\)/);
    expect(desk).toMatch(/if \(!flag\.enabled\) return/);
    expect(app).not.toMatch(/DriverPayWorkspace/);
    const palette = readFileSync(join(root, "src/features/control/components/CommandPalette.tsx"), "utf8");
    expect(palette).toMatch(/useControlNavigation\(\)/);
    expect(palette).not.toMatch(/CONTROL_NAV/);
  });

  it("database refuses Driver Pay requests while off, without gating legacy pay terms", () => {
    const sql = readFileSync(join(root, "supabase/migrations/20261218101900_driver_pay_05_feature_switch.sql"), "utf8");
    expect(sql).toMatch(/key='DRIVER_PAY_ENABLED'/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION driver_pay\.require_agreement_org[\s\S]*DRIVER_PAY_FEATURE_DISABLED/);
    expect(sql).toMatch(/run_draft_scheduler[\s\S]*IF NOT driver_pay\.feature_enabled\(\) THEN RETURN 0/);
    expect(sql).not.toMatch(/FUNCTION driver_pay\.require_permission\(/);
    expect(sql).not.toMatch(/INSERT INTO public\.app_settings/);
  });
});
