/**
 * One address, two designs: the desktop page from 1024px up, the touch page
 * below it. Only the one on screen is loaded. The desktop frame stays put while
 * a page's code arrives.
 */
import { Suspense, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsDesktop } from "../hooks/useIsDesktop";

export function BySize({ touch, desktop }: { touch: ReactNode; desktop: ReactNode }) {
  if (!useIsDesktop()) return <>{touch}</>;
  return (
    <Suspense fallback={<div aria-busy="true" className="space-y-4 px-6 pt-[22px]"><Skeleton className="h-8 w-80" /><Skeleton className="h-64 w-full rounded-[14px]" /></div>}>
      {desktop}
    </Suspense>
  );
}
