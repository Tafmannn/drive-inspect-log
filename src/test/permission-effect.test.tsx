import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { permissionGroup, permissionNote, takesEffect } from "@/lib/permissionEffect";

const h = vi.hoisted(() => ({ isSuperAdmin: true, overrides: {} as Record<string, { grant_type: string }> }));
const CATALOG = [
  { key: "pod.view", label: "View PODs", category: "pod", description: null, is_sensitive: false },
  { key: "pod.manage", label: "Manage PODs", category: "pod", description: null, is_sensitive: true },
  { key: "jobs.edit", label: "Edit jobs", category: "jobs", description: null, is_sensitive: false },
  { key: "driver_pay.payments.view", label: "View payments", category: "driver_pay", description: null, is_sensitive: true },
];
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isSuperAdmin: h.isSuperAdmin }) }));
vi.mock("@/hooks/useUserManagement", () => ({
  usePermissions: () => ({ data: { catalog: CATALOG, role_defaults: { "jobs.edit": true }, overrides: h.overrides }, isLoading: false }),
  useSetPermissionOverride: () => ({ mutate: vi.fn(), isPending: false }),
}));
import { PermissionEditor } from "@/features/users/components/PermissionEditor";

afterEach(() => { cleanup(); h.isSuperAdmin = true; h.overrides = {}; });
const note = (role: string) => { render(<PermissionEditor userId="u1" userRole={role} />); return screen.getByRole("note").textContent; };
const row = (label: string) => within(screen.getByText(label).parentElement!);

describe("which permission choices take effect", () => {
  it("follows what the database checks for each role", () => {
    expect(["pod.view", "pod.manage", "driver_pay.payments.view", "jobs.edit"].map((k) => takesEffect(k, "driver"))).toEqual([true, true, false, false]);
    expect(["pod.view", "pod.manage", "driver_pay.payments.view", "jobs.edit"].map((k) => takesEffect(k, "admin"))).toEqual([false, false, true, false]);
    expect(CATALOG.some((p) => takesEffect(p.key, "super_admin"))).toBe(false);
  });

  it("knows every permission the migrations check", () => {
    const dir = join(process.cwd(), "supabase/migrations");
    const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    const checks = /(?:current_user_has_permission\(|require_permission\(|user_has_permission\([^,;]{1,40},|statement_actor_allowed\([^,;]+,[^,;]+,)\s*'([a-z_.]+)'/g;
    const keys = [...new Set([...sql.matchAll(checks)].map((m) => m[1]))];
    expect(keys).toEqual(expect.arrayContaining(["pod.view", "pod.manage", "driver_pay.audit.view"]));
    expect(keys.filter((k) => !permissionGroup(k))).toEqual([]);
  });
});

describe("the note on someone's permissions", () => {
  it("names the POD choices for a driver", () => {
    expect(note("driver")).toBe(`Only "View PODs" and "Manage PODs" change what a driver can do. The rest are recorded, but their role still decides. To limit anything else, change their role or suspend them.`);
    expect(screen.getByText("Default is what a driver normally gets.")).toBeTruthy();
  });
  it("names the Driver Pay choices for an admin", () => {
    expect(note("admin")).toMatch(/^Only the Driver Pay choices change what an admin can do\./);
  });
  it("says a super admin's choices change nothing", () => {
    expect(note("super_admin")).toBe("A super admin always has every permission. Choices here are recorded, but they change nothing.");
  });
  it("never names a permission an ordinary admin can't see", () => {
    h.isSuperAdmin = false;
    expect(note("driver")).toMatch(/^Only "View PODs" changes what a driver can do\./);
    cleanup();
    expect(note("admin")).toMatch(/^Choices here are recorded, but they don't change what this person can do yet\./);
  });
  it("no longer says that nothing is enforced", () => {
    for (const role of ["driver", "admin"]) expect(permissionNote(role, CATALOG)).not.toMatch(/not enforced|don't change/);
  });
});

describe("the label beside each choice", () => {
  it("only says recorded when the choice changes nothing", () => {
    h.overrides = { "pod.view": { grant_type: "allow" }, "pod.manage": { grant_type: "deny" }, "jobs.edit": { grant_type: "deny" } };
    render(<PermissionEditor userId="u1" userRole="driver" />);
    expect(row("View PODs").getByText("Allowed")).toBeTruthy();
    expect(row("Manage PODs").getByText("Not allowed")).toBeTruthy();
    expect(row("Edit jobs").getByText("Recorded deny")).toBeTruthy();
  });
  it("keeps the same choice as recorded for an admin, who always has PODs", () => {
    h.overrides = { "pod.view": { grant_type: "deny" } };
    render(<PermissionEditor userId="u1" userRole="admin" />);
    expect(row("View PODs").getByText("Recorded deny")).toBeTruthy();
  });
});
