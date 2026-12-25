/**
 * Turns the change records into sentences: who did what, what it was before and
 * what it is now. Pure rules. A record with no wording of its own keeps its name
 * and shows its values, so nothing is ever hidden.
 */
import { FEATURE_FLAGS, flagValueIsOn } from "@/lib/featureFlags";
import { overrideStatusLabel, overrideWarnings } from "@/lib/jobStatusOverride";
import type { Tables } from "@/integrations/supabase/types";
import type { Person } from "./orgHealth";
import { dayText } from "./when";

export type AuditRow = Tables<"admin_audit_log">;
export interface OverrideRow { id: string; actor_id: string | null; job_id: string; org_id: string | null; from_status: string; to_status: string; reason: string; created_at: string; reg: string | null }

/** What the change touches, for the "Access and money" switch. */
export type ChangeGroup = "access" | "money" | "other";
export interface ChangeField { label: string; was: string | null; now: string }
export interface Change {
  id: string;
  at: string;
  who: string;
  what: string;
  group: ChangeGroup;
  orgId: string | null;
  fields: ChangeField[];
  /** The reason someone typed. */
  reason: string | null;
  /** What the change does, when that is known. */
  effect: string | null;
  open: { label: string; to: string } | null;
}

export interface Names {
  people: Map<string, Person>;
  permissions: Map<string, string>;
  today: string;
}

type Values = Record<string, unknown>;
const values = (state: unknown): Values => (state && typeof state === "object" && !Array.isArray(state) ? (state as Values) : {});
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const spoken = (key: string) => {
  const s = key.replace(/[_.]+/g, " ").trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const ROLES: Record<string, string> = { driver: "Driver", admin: "Admin", super_admin: "Super admin", client: "Customer portal user" };
const A_ROLE: Record<string, string> = { driver: "a driver", admin: "an admin", super_admin: "a super admin", client: "a customer portal user" };
const STATUSES: Record<string, string> = { active: "Active", suspended: "Suspended", pending_activation: "Invited" };
const LABELS: Record<string, string> = {
  first_name: "First name", last_name: "Last name", display_name: "Name shown", full_name: "Full name", role: "Role", jwt_role: "Role at sign-in",
  account_status: "Account", internal_notes: "Notes", phone: "Phone", licence_expiry: "Licence ends", date_of_birth: "Date of birth",
};
const SKIP = new Set(["id", "org_id", "auth_user_id", "user_id", "created_at", "updated_at", "updated_by", "reason", "note", "activated_by", "suspended_by", "archived_by", "restored_by"]);

function shown(key: string, value: unknown, today: string): string {
  if (value == null || value === "") return "Not set";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (key === "role" || key === "jwt_role") return ROLES[String(value)] ?? String(value);
  if (key === "account_status") return STATUSES[String(value)] ?? String(value);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}([T ]|$)/.test(value)) return dayText(value.slice(0, 10), today);
  if (Array.isArray(value)) return value.length ? value.map(String).join(", ") : "None";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** The values that differ. With nothing recorded from before, "was" is left out rather than guessed. */
function differences(before: unknown, after: unknown, today: string): ChangeField[] {
  const old = values(before);
  const now = values(after);
  const known = before != null;
  return Object.keys(now)
    .filter((k) => !SKIP.has(k) && (!known || JSON.stringify(old[k] ?? null) !== JSON.stringify(now[k] ?? null)))
    .map((k) => ({ label: LABELS[k] ?? spoken(k), was: known ? shown(k, old[k], today) : null, now: shown(k, now[k], today) }));
}

const NO_SIGN_IN = "They can't use the app until the account is switched back on.";
const FLAG_DELAY = "Devices pick this up within 5 minutes, or when the app is reopened.";

function setting(row: AuditRow, today: string): Pick<Change, "what" | "group" | "fields" | "effect"> {
  const key = text(values(row.after_state).key) ?? text(values(row.before_state).key) ?? "a setting";
  const was = values(row.before_state).value;
  const now = values(row.after_state).value;
  const flag = FEATURE_FLAGS.find((f) => f.key === key);
  if (flag) {
    const on = flagValueIsOn(now);
    return {
      what: `Turned ${on ? "on" : "off"} ${flag.label}`, group: flag.key === "DRIVER_PAY_ENABLED" ? "money" : "other", effect: FLAG_DELAY,
      fields: [{ label: flag.label, was: row.before_state ? (flagValueIsOn(was) ? "On" : "Off") : null, now: on ? "On" : "Off" }],
    };
  }
  const isPricing = key === "pricing_defaults";
  const objects = typeof now === "object" && now !== null;
  return {
    what: row.action === "app_setting_delete" ? `Removed the setting ${spoken(key)}` : isPricing ? "Changed the pricing rules" : `Changed the setting ${spoken(key)}`,
    group: isPricing ? "money" : "other", effect: null,
    fields: objects ? differences(row.before_state ? was ?? {} : null, now, today) : [{ label: spoken(key), was: row.before_state ? shown("", was, today) : null, now: row.after_state ? shown("", now, today) : "Removed" }],
  };
}

/**
 * The database checks a person's own choice for these permissions only (pod_storage_follow_permissions
 * and driver_pay.require_permission). Every other one is stored, and their role still decides.
 */
const permissionEffect = (key: string) => (/^pod\.(view|manage)$/.test(key) ? "A driver's access to POD files follows this. Admins always have it."
  : key.startsWith("driver_pay.") ? "An admin's access to Driver Pay follows this. Drivers never have it."
  : "This is only recorded. What they can do is still set by their role.");

export function describeAudit(row: AuditRow, names: Names): Change {
  const before = values(row.before_state);
  const after = values(row.after_state);
  const target = row.target_user_id ? names.people.get(row.target_user_id) : undefined;
  const email = text(after.email) ?? text(before.email);
  const name = target?.name ?? email ?? "someone";
  const its = `${name}'s`;
  const role = String(after.role ?? target?.role ?? "");
  const who = (row.performed_by ? names.people.get(row.performed_by)?.name : undefined) ?? (row.performed_by_email === "unknown" ? null : text(row.performed_by_email)) ?? "Not recorded";
  const base: Change = {
    id: row.id, at: row.created_at, who, what: spoken(row.action), group: "access",
    orgId: row.target_org_id ?? text(after.org_id) ?? target?.orgId ?? null,
    fields: differences(row.before_state, row.after_state, names.today),
    reason: text(after.reason) ?? text(after.note), effect: null,
    open: target?.role === "driver" ? { label: "Open driver", to: `/admin/drivers/${row.target_user_id}` } : row.target_user_id ? { label: "Open users", to: "/super-admin/users" } : null,
  };
  const as = (what: string, extra: Partial<Change> = {}): Change => ({ ...base, what, ...extra });

  switch (row.action) {
    case "create_user": return as(`Added ${name}${A_ROLE[role] ? ` as ${A_ROLE[role]}` : ""}`, { fields: [{ label: "Role", was: null, now: shown("role", role || null, names.today) }, ...(email ? [{ label: "Email", was: null, now: email }] : [])] });
    case "resend_invite": return as(`Sent ${its} invite again`, { fields: [] });
    case "update_profile": return as(`Changed ${its} details`, { group: "other" });
    case "update_driver_profile": return as(`Changed ${its} driver details`, { group: "other" });
    case "set_role": return as(A_ROLE[role] ? `Made ${name} ${A_ROLE[role]}` : `Changed ${its} role`, { effect: role === "admin" ? "An admin can see every job in their organisation and manage its users." : null });
    case "sync_role_from_db": return as(`Refreshed ${its} role at sign-in`, { group: "other", effect: "This copies the role already saved here to their sign-in. It doesn't give them a new one." });
    case "set_permission_override": {
      const key = String(after.permission_key ?? "");
      const grant = String(after.grant_type ?? "");
      const now = { allow: "Allowed", deny: "Not allowed", default: "Same as others in their role" }[grant] ?? grant;
      return as(`Changed ${its} permissions`, { fields: [{ label: names.permissions.get(key) ?? spoken(key), was: null, now }], effect: permissionEffect(key) });
    }
    case "activate": return as(`Switched on ${its} account`);
    case "reactivate": return as(`Switched ${its} account back on`);
    case "suspend": case "deactivate": return as(`Suspended ${its} account`, { effect: NO_SIGN_IN });
    case "archive_driver": return as(`Archived ${name}`, { fields: [] });
    case "restore_driver": return as(`Brought ${name} back from the archive`, { fields: [] });
    case "create_org": return as(`Added the organisation ${text(after.name) ?? ""}`.trim(), { fields: [], open: null });
    case "portal_invite": return as(`Invited ${name} to the customer portal`, { fields: email ? [{ label: "Email", was: null, now: email }] : [], open: null });
    case "portal_resend": return as(`Sent ${its} customer portal invite again`, { fields: [], open: null });
    case "portal_suspend": return as(`Suspended ${its} customer portal access`, { open: null });
    case "portal_reactivate": return as(`Switched ${its} customer portal access back on`, { open: null });
    case "portal_remove": return as(`Removed ${name} from the customer portal`, { fields: [], open: null });
    case "assign_driver": return as(`Added ${name} as a driver`);
    case "assign_driver_denied": return as(`Tried to add ${name} as a driver, and was refused`, { fields: [], effect: "Nothing was changed." });
    case "invoice_emailed": {
      const number = text(after.invoice_number);
      const to = text(after.recipient) ?? text(after.to) ?? text(after.recipient_email);
      return as(number ? `Emailed invoice ${number}` : "Emailed an invoice", { group: "money", fields: to ? [{ label: "Sent to", was: null, now: to }] : [], open: null });
    }
    case "app_setting_insert": case "app_setting_update": case "app_setting_delete": return { ...base, ...setting(row, names.today), open: { label: "Open settings", to: "/super-admin/settings" } };
    default: return as(spoken(row.action), { group: "other" });
  }
}

/** A super admin putting a job into a different status. Moving to or from completed decides whether it can be invoiced. */
export function describeOverride(row: OverrideRow, names: Names): Change {
  const completed = row.from_status === "completed" || row.to_status === "completed";
  return {
    id: `override:${row.id}`, at: row.created_at, group: completed ? "money" : "other", orgId: row.org_id,
    who: (row.actor_id ? names.people.get(row.actor_id)?.name : undefined) ?? "Not recorded",
    what: `Corrected the status of ${row.reg ?? "a job"}`,
    fields: [{ label: "Job status", was: statusText(row.from_status), now: statusText(row.to_status) }],
    reason: text(row.reason), effect: overrideWarnings(row.from_status, row.to_status)[0] ?? null,
    open: { label: "Open job", to: `/jobs/${row.job_id}` },
  };
}

/** "Pod Ready" reads as "POD ready". */
export const statusText = (status: string): string => {
  const words = overrideStatusLabel(status).toLowerCase().replace(/\bpod\b/, "POD");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function mergeChanges(audit: AuditRow[], overrides: OverrideRow[], names: Names): Change[] {
  return [...audit.map((r) => describeAudit(r, names)), ...overrides.map((r) => describeOverride(r, names))].sort((a, b) => b.at.localeCompare(a.at));
}

export function findChanges(changes: Change[], by: { accessAndMoney: boolean; orgId: string | null; search: string }, orgName: (id: string | null) => string): Change[] {
  const words = by.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return changes.filter((c) => (!by.accessAndMoney || c.group !== "other") && (!by.orgId || c.orgId === by.orgId)
    && words.every((w) => `${c.who} ${c.what} ${orgName(c.orgId)} ${c.fields.map((f) => `${f.label} ${f.was ?? ""} ${f.now}`).join(" ")}`.toLowerCase().includes(w)));
}
