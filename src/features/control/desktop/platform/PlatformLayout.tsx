/** Puts the desktop frame round the Super Admin pages and the Admin ones outside /control. On a phone or small tablet it adds nothing. */
import { Outlet } from "react-router-dom";
import { useIsDesktop } from "../../hooks/useIsDesktop";
import { DesktopFrame } from "../DesktopFrame";

export function PlatformLayout() {
  return useIsDesktop() ? <DesktopFrame><Outlet /></DesktopFrame> : <Outlet />;
}
