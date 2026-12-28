/**
 * Phones close the app when someone switches to another one, and it then starts
 * again on the home page. Send the same person back to the Command Center page
 * they were on. The page's own guard still decides whether they may open it.
 *
 * Once per app start, only when it started on the home page, and only on touch
 * devices: a computer keeps its pages open, so "/" there was asked for.
 */
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { readInterruptedInspection } from "@/lib/activeInspection";
import { forgetStaffPage, readStaffPage, rememberStaffPage } from "@/lib/lastStaffPage";

const isTouch = () => !!window.matchMedia?.("(pointer: coarse)").matches;

export function ResumeStaffPage() {
  const { authLoading, user, isAdmin } = useAuth();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const startedAt = useRef(pathname);
  const started = useRef(false);
  const userId = user?.id ?? null;
  const unconfirmed = user?.accountStatus === "unconfirmed";

  useEffect(() => {
    if (authLoading) return;
    if (!started.current) {
      started.current = true;
      // An interrupted inspection comes first: ResumeInterruptedInspection opens it.
      const page = startedAt.current === "/" && pathname === "/" && isTouch() && !readInterruptedInspection(userId)
        ? readStaffPage(userId) : null;
      // Added to the history, so Back goes to the home page.
      if (page) { void navigate(page); return; }
    }
    // On a weak signal nobody is staff yet, so what was saved stands until they are confirmed.
    if (unconfirmed) return;
    if (!userId || !isAdmin || !/^\/control(\/|$)/.test(pathname)) { forgetStaffPage(); return; }
    const remember = () => rememberStaffPage(pathname + search, userId);
    remember();
    // Counted from when they left the app, however long the page had been open.
    const onHide = () => { if (document.visibilityState === "hidden") remember(); };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [authLoading, userId, unconfirmed, isAdmin, pathname, search, navigate]);

  return null;
}
