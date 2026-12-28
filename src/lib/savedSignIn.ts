import type { User } from "@supabase/supabase-js";

/**
 * The sign-in supabase-js keeps on this device, under its default name. Its own methods
 * won't say who that is, or let go of it, while the server can't be reached.
 */
function key(): string {
  return `sb-${new URL(import.meta.env.VITE_SUPABASE_URL as string).hostname.split(".")[0]}-auth-token`;
}

/** Who is signed in on this device, before the server has confirmed it. Never a reason to open anything. */
export function savedUser(): User | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key()) ?? "null") as { refresh_token?: string; user?: User } | null;
    return saved?.refresh_token && saved.user?.id ? saved.user : null;
  } catch {
    return null;
  }
}

export function forgetSavedSignIn(): void {
  try {
    localStorage.removeItem(key());
  } catch { /* storage unavailable: nothing was saved */ }
}
