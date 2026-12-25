/** The desktop frame for a page that lives outside the Command Center routes, such as one job. */
import type { ReactNode } from "react";
import { DesktopSidebar } from "./DesktopSidebar";
import { DesktopTopbar } from "./DesktopTopbar";
import "./desktop.css";

export function DesktopFrame({ children }: { children: ReactNode }) {
  return (
    <div className="cc-frame flex h-dvh w-full overflow-hidden">
      <DesktopSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <DesktopTopbar />
        <main data-scroll-root className="flex-1 overflow-y-auto overscroll-contain rounded-tl-[18px] bg-background">{children}</main>
      </div>
    </div>
  );
}
