import type { MotHistory, MotTest } from "../../supabase/functions/_shared/dvsaMot.ts";
export type { MotHistory, MotTest };

export function mileageMiles(test: MotTest): number | null {
  if (test.mileage === null || !test.unit) return null;
  return test.unit === "km" ? test.mileage / 1.609344 : test.mileage;
}
export function readings(history: MotHistory) {
  return (history.tests ?? []).flatMap(test => {
    const miles = mileageMiles(test);
    return miles === null ? [] : [{ date: test.completedDate, miles, test }];
  }).sort((a,b) => a.date.localeCompare(b.date));
}
export function historyWarnings(history: MotHistory, collectionMiles?: string) {
  const list = readings(history);
  const warnings: string[] = [];
  if (list.some((item,i) => i > 0 && item.date > list[i-1].date && item.miles < list[i-1].miles - 1))
    warnings.push("Recorded mileage decreases between tests. Check for recording errors, unit changes or odometer replacement.");
  const last = list[list.length - 1];
  if (last && collectionMiles?.trim() && /^\d+$/.test(collectionMiles) && Number(collectionMiles) < last.miles - 1)
    warnings.push("Collection mileage is below the latest recorded MOT mileage. Confirm the reading and units; an odometer replacement or recording error may explain this.");
  const latest = history.tests?.[0];
  if (latest?.result === "FAILED") warnings.push("Latest recorded test failed. Check current MOT status and any repair or retest evidence with admin.");
  if (latest?.defects?.some(d => d.dangerous || d.type === "MAJOR")) warnings.push("Latest recorded test includes dangerous or major defects. Confirm whether they were rectified before movement.");
  const seen = new Map<string, Set<string>>();
  for (const test of history.tests ?? []) for (const defect of test.defects ?? []) {
    if (defect.type !== "ADVISORY") continue;
    const key = defect.text.toLowerCase().replace(/\s+/g, " ").trim();
    const dates = seen.get(key) ?? new Set<string>();
    dates.add(test.completedDate.slice(0,10)); seen.set(key, dates);
  }
  if ([...seen.values()].some(dates => dates.size > 1)) warnings.push("Identical advisories appear on multiple test dates. Pay particular attention during inspection.");
  return warnings;
}
