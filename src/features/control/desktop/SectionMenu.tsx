/** The pages inside one part of the app: in the menu under its name, or along the top of the page while the menu is folded. */
import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";

/** A count that did not load is left out, never shown as 0. */
export interface SectionPage { label: string; to: string; count?: number; current: boolean }
interface SectionProps { label: string; pages: SectionPage[] }

export function SectionMenu({ label, pages }: SectionProps) {
  const { pathname } = useLocation();
  const list = useRef<HTMLUListElement>(null);
  // These sit low in the menu, so on a short screen the pages would open below the fold.
  useEffect(() => { list.current?.scrollIntoView?.({ block: "nearest" }); }, [pathname]);
  return (
    <ul ref={list} aria-label={label} className="mb-1.5 mt-0.5 space-y-px">
      {pages.map((p) => (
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

export function SectionRow({ label, pages }: SectionProps) {
  return (
    <nav aria-label={label}>
      <ul className="-mx-2.5 flex flex-wrap gap-1">
        {pages.map((p) => (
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
