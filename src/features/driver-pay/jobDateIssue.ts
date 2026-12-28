/** Mirrors driver_pay_workspace_jobs. The server compares elapsed days. */
export function jobDateIssue(from: string, to: string): string | null {
  if (!from || !to) return "Choose both dates to see jobs.";
  const days = [from, to].map(value => Date.parse(value + "T00:00:00Z"));
  if (days.some((day, i) => !Number.isFinite(day) ||
      new Date(day).toISOString().slice(0, 10) !== [from, to][i] ||
      [from, to][i].startsWith("0000"))) return "Choose valid job dates.";
  const difference = days[1] - days[0];
  if (difference < 0) return "Choose a start date that is on or before the end date.";
  if (difference > 366 * 86400000) return "Choose an end date within 366 days of the start date.";
  return null;
}
