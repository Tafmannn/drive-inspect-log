/** Times as a person would say them on the Super Admin pages. UK time throughout. */
import { dayLabel, ukToday } from "@/lib/collectionDate";
import { inSentence } from "../jobs/jobLines";
import { clock, dayMinutes } from "../planTime";

/** "Today", "Yesterday", "Thu 3 Dec", or "3 Dec 2025" once it is another year. */
export function dayText(day: string, today: string): string {
  const label = dayLabel(day, today);
  if (!label) return "Date not recorded";
  if (/^(Today|Tomorrow|Yesterday)$/.test(label) || day.slice(0, 4) === today.slice(0, 4)) return label;
  return new Date(`${day.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "6 min ago", "3h ago", "Yesterday", "Thu 3 Dec". */
export function agoText(iso: string, nowMs: number, today: string): string {
  const min = Math.floor((nowMs - Date.parse(iso)) / 60_000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  const day = ukToday(new Date(iso));
  return day === today ? `${Math.floor(min / 60)}h ago` : dayText(day, today);
}

/** "08:40" today, otherwise "Yesterday 18:40" or "Thu 3 Dec 18:40". */
export function sinceText(iso: string, today: string): string {
  const day = ukToday(new Date(iso));
  const time = clock(dayMinutes(iso, day) ?? 0);
  return day === today ? time : `${dayText(day, today)} ${time}`;
}

/** The same moment inside a sentence: "today at 08:40", "yesterday at 18:40". */
export function momentIn(iso: string, today: string): string {
  const day = ukToday(new Date(iso));
  return `${inSentence(dayText(day, today))} at ${clock(dayMinutes(iso, day) ?? 0)}`;
}

/** "a", "a and b", "a, b and c", or "a, b and 4 more". */
export function listText(items: string[], show = 3): string {
  const shown = items.length > show ? [...items.slice(0, show - 1), `${items.length - show + 1} more`] : items;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}
