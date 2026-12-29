/**
 * Filters, ticks and choices on a Driver Pay section, still there after opening a job and pressing Back.
 * They belong to one entry in the browser history, so opening Driver Pay afresh starts clean.
 */
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useLocation } from "react-router-dom";

const kept = new Map<string, unknown>();
/** Entries someone opened a job from. Only these are picked up again. */
const left = new Set<string>();
export const leavePay = (entry: string) => { left.add(entry); };

/** `useState` that survives a visit to a job. `name` must be unique on the page. */
export function usePayMemory<T>(name: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const { key } = useLocation(), id = `${key}:${name}`;
  const [value, setValue] = useState<T>(() => left.has(key) && kept.has(id) ? kept.get(id) as T : initial);
  // Changing a date gives the page a new entry without leaving it, so what is on screen moves along.
  useEffect(() => { kept.set(id, value); }, [id, value]);
  return [value, setValue];
}
