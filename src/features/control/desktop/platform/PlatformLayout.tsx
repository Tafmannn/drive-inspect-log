/** Puts the desktop frame round the Super Admin pages and the Admin ones outside /control. On a phone or small tablet it adds nothing. */
import { Outlet } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { useIsDesktop } from "../../hooks/useIsDesktop";
import { DesktopFrame } from "../DesktopFrame";

export function PlatformLayout() {
  return useIsDesktop() ? <DesktopFrame><Outlet /></DesktopFrame> : <Outlet />;
}

/** The same, for a page drivers also open. A driver keeps the page as it is, whatever the screen. */
export function AdminDeskLayout() {
  const { isAdmin, isSuperAdmin } = useAuth();
  return isAdmin || isSuperAdmin ? <PlatformLayout /> : <Outlet />;
}
