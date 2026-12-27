import { useContext, type ReactNode } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { useOwnProfilePhotoPath, useProfilePhotoUrl } from "@/hooks/useProfilePhoto";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";

export const BRAND_BANNER_SURFACE = "bg-gradient-to-r from-[#173E80] to-[#24599C]";
export const BRAND_AVATAR_SURFACE = "border border-white/30 bg-[#173E80] text-white";
export const BRAND_ROW_LAYOUT = "mx-auto flex min-h-14 max-w-5xl items-center justify-between gap-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] py-1.5 sm:px-6 lg:px-8";

const SRC_W = 700;
const SRC_H = 474;
const MARK = { x: 114, y: 15, w: 450, h: 236 };
const MARK_HEIGHT = 26; // CSS px
const k = MARK_HEIGHT / MARK.h;

export function BrandLockup() {
  return (
    <>
      <span
            aria-hidden
            className="relative block shrink-0 overflow-hidden"
            style={{ width: MARK.w * k, height: MARK_HEIGHT }}
          >
            <img
              src="/axentra-logo-lockup-white.webp"
              alt=""
              decoding="async"
              draggable={false}
              className="absolute max-w-none select-none"
              style={{ width: SRC_W * k, height: SRC_H * k, left: -MARK.x * k, top: -MARK.y * k }}
            />
          </span>
          <span className="flex min-w-0 flex-col items-start text-left">
            <span className="text-[15px] font-semibold leading-[18px] tracking-[0.1em] text-white">AXENTRA</span>
            <span className="truncate text-[11px] font-medium leading-[14px] tracking-[0.01em] text-white/90">Vehicle Logistics</span>
          </span>
    </>
  );
}

/** Identical status-bar colour on every signed-in shell; zero height in a browser tab. */
export function BrandStatusBar() {
  return <div aria-hidden className="h-[env(safe-area-inset-top,0px)] shrink-0 bg-[#101F3D]" />;
}

export function BrandRoleBadge({ children }: { children: ReactNode }) {
  return (
    <span className="hidden h-6 shrink-0 items-center rounded-full border border-white/35 bg-white/10 px-2 text-[12px] font-medium text-white min-[360px]:inline-flex">
      {children}
    </span>
  );
}

/** The signed-in person's photo, or their initial. Needs the query client. */
export function BrandAvatar({ initial }: { initial: string }) {
  const { data: path } = useOwnProfilePhotoPath();
  const url = useProfilePhotoUrl(path);
  return <Avatar className={cn("h-9 w-9 text-[15px] font-semibold shadow-sm", BRAND_AVATAR_SURFACE)}>
    {url && <AvatarImage src={url} alt="" />}
    <AvatarFallback className="bg-[#173E80] text-white">{initial}</AvatarFallback>
  </Avatar>;
}

export function BrandHeader({ className, rowClassName }: { className?: string; rowClassName?: string }) {
  const navigate = useNavigate();
  const { user, isSuperAdmin, isAdmin } = useAuth();
  // Someone whose account couldn't be read is held as a driver; don't tell an admin that's what they are.
  const unconfirmed = user?.accountStatus === "unconfirmed";
  const roleLabel = isSuperAdmin ? "Super Admin" : isAdmin ? "Admin" : "Driver App";
  const queryClient = useContext(QueryClientContext);
  const initial = (user?.name?.trim()[0] ?? "A").toUpperCase();

  return (
    <header className={cn("shrink-0", BRAND_BANNER_SURFACE, className)}>
      <BrandStatusBar />
      <div data-axentra-brand-row className={cn(BRAND_ROW_LAYOUT, rowClassName)}>
        <button type="button" onClick={() => navigate("/")} aria-label="Go to dashboard"
          className="-ml-1.5 flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl px-1.5">
          <BrandLockup />
        </button>
        <div className="flex shrink-0 items-center gap-2">
          {!unconfirmed && <BrandRoleBadge>{roleLabel}</BrandRoleBadge>}
          {(
            <button type="button" onClick={() => navigate("/profile")}
              aria-label={`Profile${user?.name ? ` — ${user.name}` : ""}`}
              className="-mr-1 flex h-11 w-11 items-center justify-center rounded-full motion-safe:transition-transform motion-safe:active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
              {queryClient && user?.id && !unconfirmed ? (
                <BrandAvatar key={user.id} initial={initial} />
              ) : (
                <span aria-hidden className={cn("flex h-9 w-9 items-center justify-center rounded-full text-[15px] font-semibold shadow-sm", BRAND_AVATAR_SURFACE)}>{initial}</span>
              )}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
