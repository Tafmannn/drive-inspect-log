/** The filters of a list, kept in the page address so links, Back and a refresh return to the same rows. */
import { useCallback } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useAddressSearch } from "@/hooks/useAddressSearch";

export function useListAddress() {
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  /** A blank value takes the filter off. `step` makes it something Back undoes. */
  const put = useCallback((changed: Record<string, string>, step = false) => setParams((now) => {
    const next = new URLSearchParams(now);
    for (const [key, value] of Object.entries(changed)) if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: !step }), [setParams]);
  const { search, setSearch, typed } = useAddressSearch(params.get("search") ?? "", (term) => put({ search: term.trim() }));
  /** Another view, with whatever has been typed so far. */
  const show = useCallback((changed: Record<string, string>) => put({ ...changed, search: typed().trim() }), [put, typed]);
  const query = params.toString();
  return { params, search, setSearch, show, put, /** Where Back returns to from a record. */ from: query ? `${pathname}?${query}` : pathname };
}
