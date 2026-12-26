/** Opens a saved onboarding file. They are kept in a private store, so a link is made when it is asked for. */
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";

const STORE = "onboarding-docs";

/** The file's place in the store, from the saved link or a bare path. Null when it was never in it. */
export function storedPath(fileUrl: string): string | null {
  const url = fileUrl.trim();
  if (!url) return null;
  if (!/^https?:/i.test(url)) return url;
  const after = url.split(`/${STORE}/`)[1]?.split("?")[0];
  return after ? decodeURIComponent(after) : null;
}

export async function openDocument(fileUrl: string): Promise<void> {
  const path = storedPath(fileUrl);
  // Opened before the link is ready, or the browser blocks it as a pop-up.
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  const link = path ? (await supabase.storage.from(STORE).createSignedUrl(path, 300).catch(() => null))?.data?.signedUrl : fileUrl;
  if (link && tab) { tab.location.href = link; return; }
  tab?.close();
  toast({ title: "This file can't be opened", description: "The file store refused it, or the file is no longer there. Ask a super admin to check it.", variant: "destructive" });
}
