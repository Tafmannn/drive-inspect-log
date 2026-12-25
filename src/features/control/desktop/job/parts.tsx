/** Small shared pieces of the desktop Job page. */
import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { quiet, small } from "../JobAdvice";

export function Card({ title, side, children, className }: { title: string; side?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("rounded-[14px] border bg-card [box-shadow:var(--shadow-card)] px-4 pb-4 pt-2", className)}>
      <div className="mb-1.5 flex min-h-[34px] flex-wrap items-center [&_button]:-my-px justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="text-[15px] font-semibold leading-[22px] tracking-[-0.01em]">{title}</h2>
        {side}
      </div>
      {children}
    </section>
  );
}

export const Go = ({ to, main, children }: { to: string; main?: boolean; children: ReactNode }) => (
  <Button asChild size="sm" variant={main ? "default" : "outline"} className={main ? small : quiet}><Link to={to}>{children}</Link></Button>
);

export const Act = ({ onClick, main, disabled, children }: { onClick: () => void; main?: boolean; disabled?: boolean; children: ReactNode }) => (
  <Button type="button" size="sm" variant={main ? "default" : "outline"} className={main ? small : quiet} onClick={onClick} disabled={disabled}>{children}</Button>
);

export const textLink = "font-semibold text-primary hover:underline";
