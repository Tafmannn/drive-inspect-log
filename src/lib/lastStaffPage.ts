/**
 * Remember which Command Center page was open, so that when a phone closes the
 * app in the background, reopening it goes back there. The installed app always
 * starts at "/". Leaving the page inside the app clears it (see ResumeStaffPage),
 * so what is still here at start-up is the page the phone closed.
 */
const KEY = "axentra.lastStaffPage.v1";
/** Longer than this since the app was last on screen, and it opens on the home page. */
export const STAFF_PAGE_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const PAGE = /^\/control(\/[^?#]*)?(\?[^#]*)?$/;

export function rememberStaffPage(page: string, userId: string, now = Date.now()): void {
  if (!PAGE.test(page)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ page, userId, at: now }));
  } catch { /* storage full or blocked: the app just opens on the home page */ }
}

export function forgetStaffPage(): void {
  try {
    localStorage.removeItem(KEY);
  } catch { /* nothing was saved */ }
}

/** The page this same person was on, if it was recent. */
export function readStaffPage(userId: string | null, now = Date.now()): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { page?: unknown; userId?: unknown; at?: unknown } | null;
    if (!userId || saved?.userId !== userId || typeof saved.page !== "string" || typeof saved.at !== "number") return null;
    const age = now - saved.at;
    return PAGE.test(saved.page) && age >= 0 && age <= STAFF_PAGE_MAX_AGE_MS ? saved.page : null;
  } catch {
    return null;
  }
}
