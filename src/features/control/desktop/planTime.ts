/**
 * Clock helpers for the day plan. Everything is measured in minutes from UK
 * midnight of the plan's day, so yesterday evening is negative and early
 * tomorrow is above 1440. Pure functions only.
 */
export const DAY = 1440;

const UK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** Minutes from UK midnight on `today` (YYYY-MM-DD) to this moment. Null when there is no valid time. */
export function dayMinutes(iso: string | null | undefined, today: string): number | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts = Object.fromEntries(UK.formatToParts(at).map((p) => [p.type, p.value]));
  const day = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  const days = Math.round((day - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return days * DAY + Number(parts.hour) * 60 + Number(parts.minute);
}

/** "14:30", "14:30:00", "2pm" or "2.30 pm" as minutes. Null for anything else. */
export function parseClock(text: string | null | undefined): number | null {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*(am|pm)?$/i.exec((text ?? "").trim());
  if (!m || (!m[2] && !m[3])) return null;
  let hours = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  const half = m[3]?.toLowerCase();
  if (half && (hours < 1 || hours > 12)) return null;
  if (half) hours = (hours % 12) + (half === "pm" ? 12 : 0);
  return hours > 23 || minutes > 59 ? null : hours * 60 + minutes;
}

/** "12:15", or "01:15 tomorrow" / "18:40 yesterday" when it falls outside the plan's day. */
export function clock(min: number): string {
  const day = Math.floor(min / DAY);
  const inDay = Math.round(min - day * DAY) % DAY;
  const text = `${String(Math.floor(inDay / 60)).padStart(2, "0")}:${String(inDay % 60).padStart(2, "0")}`;
  if (day === 0) return text;
  if (day === 1) return `${text} tomorrow`;
  if (day === -1) return `${text} yesterday`;
  return day > 0 ? `${text}, ${day} days on` : `${text}, ${-day} days ago`;
}

/** "45m", "2h" or "1h 20m". */
export function duration(min: number): string {
  const total = Math.max(0, Math.round(min));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** Small counts as words, the way a person would say them. */
export function countWord(n: number, capital = false): string {
  const word = WORDS[n] ?? String(n);
  return capital ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
