/** The Super Admin pages: in the menu under Super Admin, or along the top of the page while the menu is folded. */
import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useOrgRows, usePeople, useProblems } from "./usePlatform";

function usePages() {
  const { pathname } = useLocation();
  const orgs = useOrgRows();
  const people = usePeople();
  const problems = useProblems();
  const pages: [label: string, to: string, at: RegExp, count?: number][] = [
    ["Organisations", "/super-admin/orgs", /^\/super-admin\/orgs/, orgs.data?.length],
    // Only what happened today and may need a person. The rest is on the page.
    ["Problems", "/super-admin/errors", /^\/super-admin\/(errors|attention)/, problems.loaded ? problems.today.filter((p) => p.kind.effect === "open").length : undefined],
    ["Changes", "/super-admin/audit", /^\/super-admin\/audit/],
    ["Users", "/super-admin/users", /^\/super-admin\/users/, people.data?.filter((p) => !p.archived).length],
    ["Job corrections", "/super-admin/jobs", /^\/super-admin\/jobs/],
    ["Vehicle images", "/super-admin/vehicle-images", /^\/super-admin\/vehicle-images/],
    ["Settings", "/super-admin/settings", /^\/super-admin\/settings/],
  ];
  // A count that did not load is left out, never shown as 0.
  return pages.map(([label, to, at, count]) => ({ label, to, count, current: at.test(pathname) }));
}

export function PlatformMenu() {
  const { pathname } = useLocation();
  const list = useRef<HTMLUListElement>(null);
  // Super Admin is the last item, so on a short screen its pages would open below the fold.
  useEffect(() => { list.current?.scrollIntoView?.({ block: "nearest" }); }, [pathname]);
  return (
    <ul ref={list} aria-label="Super Admin pages" className="mb-1.5 mt-0.5 space-y-px">
      {usePages().map((p) => (
        <li key={p.to}>
          <Link to={p.to} aria-current={p.current ? "true" : undefined} className="cc-side__view flex items-center gap-2 rounded-lg py-[5px] pl-9 pr-2.5 text-[13px] leading-[18px] transition-colors">
            <span className="min-w-0 flex-1 truncate">{p.label}</span>
            {p.count != null && <span className="text-xs tabular-nums">{p.count}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function PlatformRow() {
  return (
    <nav aria-label="Super Admin pages">
      <ul className="-mx-2.5 flex flex-wrap gap-1">
        {usePages().map((p) => (
          <li key={p.to}>
            <Link to={p.to} aria-current={p.current ? "true" : undefined}
              className={cn("block rounded-lg px-2.5 py-1.5 text-[13px] font-semibold leading-[18px] transition-colors", p.current ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
              {p.label}{p.count != null && <span className="ml-1.5 tabular-nums">{p.count}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
