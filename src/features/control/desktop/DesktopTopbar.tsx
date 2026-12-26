/**
 * Desktop top bar: search or ask, start a job (or add an organisation, in Super
 * Admin), see alerts. The brand itself lives in the menu beside it.
 */
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Plus, Search } from "lucide-react";
import { CommandPalette } from "../components/CommandPalette";
import { NotificationsPopover } from "../components/NotificationsPopover";
import { PlanAnswers } from "./PlanAnswers";
import { NewOrganisation } from "./platform/NewOrganisation";
import { inPlatform } from "./platform/paths";

const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform ?? "");

export function DesktopTopbar() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const platform = inPlatform(pathname);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <header className="cc-top flex shrink-0 items-center gap-3 pl-1 pr-5">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-[38px] w-full max-w-[520px] items-center gap-2.5 rounded-[10px] border border-white/30 bg-white/10 px-3 text-left text-sm text-white/90 transition-colors hover:bg-white/20"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">Search or ask, like “unassigned after 2pm”</span>
        <kbd className="shrink-0 font-sans text-xs text-white/80">{isMac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <div className="ml-auto flex shrink-0 items-center gap-2.5">
        <button
          type="button"
          onClick={() => (platform ? setAdding(true) : navigate(`/jobs/new?from=${encodeURIComponent(pathname + search)}`))}
          className="cc-new inline-flex h-[38px] items-center gap-1.5 rounded-[10px] bg-white px-3.5 text-[13px] font-semibold leading-[18px] transition-transform active:scale-[0.97] motion-reduce:transition-none"
        >
          <Plus className="h-4 w-4" strokeWidth={2.25} aria-hidden /> {platform ? "New organisation" : "New job"}
        </button>
        <NotificationsPopover
          triggerClassName="sm:h-[38px] sm:w-[38px] rounded-[10px] border border-white/30 text-white hover:bg-white/15 hover:text-white"
          iconClassName="h-[18px] w-[18px]"
        />
      </div>
      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        placeholder="Search or ask, like “who is free” or “late”"
        renderAnswers={(query, go) => <PlanAnswers query={query} go={go} />}
      />
      {platform && <NewOrganisation open={adding} onOpenChange={setAdding} />}
    </header>
  );
}
