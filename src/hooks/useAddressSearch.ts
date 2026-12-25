/**
 * Search text that also lives in the page address, so links, Back and a refresh
 * return to the same results.
 *
 * The router applies address changes at low priority, so a box that reads its
 * text from the address can be redrawn with an older term while someone types,
 * which loses letters on a slow phone. Here the text is kept apart, and the
 * address follows once typing pauses. A link or Back that changes it wins.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const PAUSE_MS = 250;

/**
 * `saved` is the term in the address now; `write` puts a new one there.
 * `typed()` is the very latest text, for a tap that lands before `search` catches up.
 */
export function useAddressSearch(saved: string, write: (term: string) => void) {
  const [search, setText] = useState(saved);
  const latest = useRef(saved);
  const written = useRef(saved);
  const timer = useRef<number>();
  const writeNow = useRef(write);

  useLayoutEffect(() => { writeNow.current = write; });
  useLayoutEffect(() => {
    if (saved === written.current) return; // our own write arriving
    window.clearTimeout(timer.current);
    written.current = latest.current = saved;
    setText(saved);
  }, [saved]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const setSearch = useCallback((term: string) => {
    latest.current = term;
    setText(term);
    window.clearTimeout(timer.current);
    const typedAt = window.location.href;
    timer.current = window.setTimeout(() => {
      // A tap on a view or a job got there first: don't undo it.
      if (window.location.href !== typedAt) return;
      written.current = term;
      writeNow.current(term);
    }, PAUSE_MS);
  }, []);
  const typed = useCallback(() => latest.current, []);

  return { search, setSearch, typed };
}
