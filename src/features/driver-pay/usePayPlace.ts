/**
 * Where someone is in Driver Pay on a phone: organisation, section and job dates.
 * Kept in the page address, in the same words as the desktop page, because a phone
 * closes the app in the background and only the address survives.
 */
import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { SECTIONS } from "@/features/control/desktop/pay/pay";
import type { Tab } from "./PayNavigation";
import { londonDate, monthStart } from "./workspaceApi";

/** On a phone no section means Overview, so the review inbox needs a word of its own. */
const wordFor = (section: { key: string }) => section.key || "inbox";

/** Someone can edit an address, so only a real day is used. */
const isDay = (value: string | null): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export function usePayPlace() {
  const [params, setParams] = useSearchParams();
  const put = useCallback((changed: Record<string, string | null>, step = false) => setParams((now) => {
    const next = new URLSearchParams(now);
    for (const [key, value] of Object.entries(changed)) if (value !== null) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: !step }), [setParams]);

  const from = params.get("from"), to = params.get("to"), section = params.get("section");
  return {
    org: params.get("org") ?? "",
    tab: SECTIONS.find((s) => wordFor(s) === section)?.tab ?? "Overview" as Tab,
    from: from === "" || isDay(from) ? from : monthStart(londonDate()),
    to: to === "" || isDay(to) ? to : londonDate(),
    /** Another organisation starts at its own overview, on the usual dates. */
    setOrg: (org: string) => put({ org, section: null, from: null, to: null }),
    /** Back returns to the section before, not out of Driver Pay. Tapping the open section changes nothing. */
    setTab: (tab: Tab) => { const word = tab === "Overview" ? null : wordFor(SECTIONS.find((s) => s.tab === tab)!); if (word !== section) put({ section: word }, true); },
    // Each navigation replaces the current URL. Commit both shortcut dates together.
    setRange: (start: string, end: string) => put({ from: start, to: end }),
    setFrom: (day: string) => put({ from: day }),
    setTo: (day: string) => put({ to: day }),
  };
}
