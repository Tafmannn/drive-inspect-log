/**
 * Which of a person's own permission choices change what they can do.
 *
 * Every choice is saved, but the database only looks at two groups of them:
 *  - POD files: the pod-pdfs and pod-photos storage policies let any admin in and check
 *    everyone else (migration 20261120140000).
 *  - Driver Pay: driver_pay.require_permission and statement_actor_allowed turn away anyone
 *    who isn't an admin, then check the admin.
 * A super admin has every permission whatever is saved (user_has_permission).
 *
 * src/test/permission-effect.test.tsx fails when a migration starts checking another one.
 */
export type PermissionGroup = "pod" | "driver_pay";

export function permissionGroup(key: string): PermissionGroup | null {
  if (key === "pod.view" || key === "pod.manage") return "pod";
  return key.startsWith("driver_pay.") ? "driver_pay" : null;
}

/** `role` is user_profiles.role: driver, admin, super_admin or client. */
export function takesEffect(key: string, role: string): boolean {
  if (role === "super_admin") return false;
  return permissionGroup(key) === (role === "admin" ? "driver_pay" : "pod");
}

const NAMES: Record<string, string> = { driver: "a driver", admin: "an admin", super_admin: "a super admin", client: "a customer" };
export const roleInWords = (role: string) => NAMES[role] ?? "this person";

/** The note above someone's permissions. `shown` is what the person reading it can see, so it never names a hidden one. */
export function permissionNote(role: string, shown: { key: string; label: string }[]): string {
  if (role === "super_admin") return "A super admin always has every permission. Choices here are recorded, but they change nothing.";
  const live = shown.filter((p) => takesEffect(p.key, role));
  if (!live.length) return "Choices here are recorded, but they don't change what this person can do yet. To limit someone, change their role or suspend them.";
  const which = role === "admin" ? "the Driver Pay choices change" : `${live.map((p) => `"${p.label}"`).join(" and ")} ${live.length === 1 ? "changes" : "change"}`;
  return `Only ${which} what ${roleInWords(role)} can do. The rest are recorded, but their role still decides. To limit anything else, change their role or suspend them.`;
}
