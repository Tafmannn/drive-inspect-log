/**
 * Desktop menu: the navy Axentra frame. Same items as every other Command Center
 * menu (role and feature-switch filtered). Folds to an icon rail on narrower
 * desktops so the work gets the room; the person's own choice is remembered.
 */
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ChevronsLeft, ChevronsRight, LayoutDashboard, Smartphone } from "lucide-react";
import { BrandAvatar, BrandLockup } from "@/components/BrandHeader";
import { cn } from "@/lib/utils";
import { NAV_ICONS } from "../config/navIcons";
import { useAdminKpis } from "../hooks/useAdminControlData";
import { useControlAccess } from "../hooks/useControlAccess";
import { useControlNavigation } from "../hooks/useControlNavigation";
import type { NavGroup } from "../types";
import { plural } from "./planTime";

const WIDE_QUERY = "(min-width: 1380px)";
const RAIL_KEY = "axentra-control-menu";

function savedRail(): boolean | null {
  try {
    const saved = localStorage.getItem(RAIL_KEY);
    return saved ? saved === "rail" : null;
  } catch {
    return null; // private mode: fall back to the window width
  }
}

/** Folded when the person chose it, otherwise when the window is narrow. */
function useRail(): [boolean, () => void] {
  const [narrow, setNarrow] = useState(() => !window.matchMedia(WIDE_QUERY).matches);
  const [chosen, setChosen] = useState<boolean | null>(savedRail);
  useEffect(() => {
    const mql = window.matchMedia(WIDE_QUERY);
    const onChange = () => setNarrow(!mql.matches);
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, []);
  const rail = chosen ?? narrow;
  const toggle = () => {
    setChosen(!rail);
    try {
      localStorage.setItem(RAIL_KEY, rail ? "open" : "rail");
    } catch { /* not remembered in private mode */ }
  };
  return [rail, toggle];
}

/** What is waiting on a page, shown beside its name. */
function useWaiting(): Record<string, { count: number; label: string }> {
  const { data } = useAdminKpis();
  return {
    "/control/jobs": { count: data?.unassigned ?? 0, label: `${plural(data?.unassigned ?? 0, "job")} with no driver` },
    "/control/pod-review": { count: data?.podReview ?? 0, label: `${plural(data?.podReview ?? 0, "POD")} to review` },
  };
}

/** One-item groups sit with the day-to-day work instead of each having a heading. */
const JOINED: Record<string, string> = { "Fleet & Drivers": "Operations", "Compliance & Audit": "Operations" };

function joinGroups(groups: NavGroup[]): NavGroup[] {
  const out: NavGroup[] = [];
  for (const group of groups) {
    if (!group.items.length) continue;
    const home = out.find((g) => g.label === JOINED[group.label]);
    if (home) home.items = [...home.items, ...group.items];
    else out.push({ ...group });
  }
  return out;
}

const LINK = "cc-side__link flex items-center gap-2.5 rounded-lg text-[13px] leading-[18px] transition-colors";

export function DesktopSidebar() {
  const [rail, toggleRail] = useRail();
  const groups = joinGroups(useControlNavigation());
  const waiting = useWaiting();
  const { userName, userEmail, userId } = useControlAccess();
  const { pathname } = useLocation();
  const isActive = (path: string) => (path === "/control" ? pathname === path : pathname === path || pathname.startsWith(`${path}/`));
  const box = rail ? "h-9 w-11 justify-center" : "px-2.5 py-[7px]";

  return (
    <aside className={cn("cc-side flex h-full shrink-0 flex-col", rail ? "w-16" : "w-[212px]")}>
      <Link to="/control" aria-label="Axentra Command Center" className="flex h-[60px] shrink-0 items-center px-3">
        <span className={cn("flex items-center gap-2.5 overflow-hidden", rail && "w-10")}><BrandLockup /></span>
      </Link>

      <nav aria-label="Command Center" className="flex-1 space-y-3 overflow-y-auto px-2.5 py-2">
        {groups.map((group) => (
          <div key={group.label}>
            {!rail && group.label !== "Overview" && <p className="cc-side__quiet px-2.5 pb-1 text-xs">{group.label}</p>}
            {rail && group.label !== "Overview" && <div aria-hidden className="cc-side__line mx-1 mb-3 border-t" />}
            <ul className="space-y-px">
              {group.items.map((item) => {
                const Icon = NAV_ICONS[item.icon] ?? LayoutDashboard;
                const wait = waiting[item.path];
                const count = wait?.count ?? 0;
                return (
                  <li key={item.path}>
                    <Link
                      to={item.path}
                      aria-current={isActive(item.path) ? "page" : undefined}
                      aria-label={count ? `${item.label}, ${wait.label}` : item.label}
                      title={count ? wait.label : rail ? item.label : undefined}
                      className={cn(LINK, box, "relative")}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden />
                      {!rail && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
                      {count > 0 && !rail && <span className="text-xs tabular-nums">{count}</span>}
                      {count > 0 && rail && <span aria-hidden className="absolute right-2 top-1.5 h-1.5 w-1.5 rounded-full bg-current" />}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="cc-side__line mx-2.5 shrink-0 space-y-px border-t py-2">
        <Link to="/" title={rail ? "Back to App" : undefined} aria-label="Back to App" className={cn(LINK, box)}>
          <Smartphone className="h-4 w-4 shrink-0" aria-hidden />
          {!rail && <span>Back to App</span>}
        </Link>
        <button type="button" onClick={toggleRail} aria-label={rail ? "Show menu names" : "Fold menu"} title={rail ? "Show menu names" : undefined} className={cn(LINK, box, !rail && "w-full")}>
          {rail ? <ChevronsRight className="h-4 w-4 shrink-0" aria-hidden /> : <ChevronsLeft className="h-4 w-4 shrink-0" aria-hidden />}
          {!rail && <span>Fold menu</span>}
        </button>
        <Link to="/profile" aria-label={`Your profile, ${userName}`} title={rail ? userName : undefined} className={cn(LINK, rail ? "h-11 w-11 justify-center" : "px-1.5 py-1.5")}>
          <BrandAvatar key={userId} initial={(userName.trim()[0] ?? "A").toUpperCase()} />
          {!rail && (
            <span className="min-w-0">
              <span className="block truncate font-semibold">{userName}</span>
              <span className="cc-side__quiet block truncate text-xs">{userEmail}</span>
            </span>
          )}
        </Link>
      </div>
    </aside>
  );
}
