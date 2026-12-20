import { AlertTriangle, CheckCircle2, Info, Loader2, ShieldAlert, WifiOff, XCircle, type LucideIcon } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  type ToastProps,
} from "@/components/ui/toast"

type Variant = NonNullable<ToastProps["variant"]>

// Tinted icon container per severity (docs/visual-refinement/NOTIFICATION_STANDARD.md).
// "default" stays icon-free: many callers use it for mixed news, so it must not
// imply success or failure.
const ICON: Partial<Record<Variant, { Icon: LucideIcon; chip: string; spin?: boolean }>> = {
  success: { Icon: CheckCircle2, chip: "bg-success-soft text-success" },
  info: { Icon: Info, chip: "bg-info-soft text-info" },
  warning: { Icon: AlertTriangle, chip: "bg-warning-soft text-warning" },
  destructive: { Icon: XCircle, chip: "bg-danger-soft text-destructive" },
  progress: { Icon: Loader2, chip: "bg-info-soft text-info", spin: true },
  offline: { Icon: WifiOff, chip: "bg-neutral-soft text-neutral" },
  critical: { Icon: ShieldAlert, chip: "bg-card text-destructive ring-1 ring-destructive/25" },
}

// Errors and restrictions interrupt the screen reader; routine news waits politely.
const ASSERTIVE: ReadonlySet<Variant> = new Set(["destructive", "critical", "warning", "offline"])

export function Toaster() {
  const { toasts } = useToast()

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, ...props }) {
        const variant: Variant = props.variant ?? "default"
        const icon = ICON[variant]
        return (
          <Toast key={id} type={ASSERTIVE.has(variant) ? "foreground" : "background"} {...props}>
            {icon && (
              <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full", icon.chip)} aria-hidden>
                <icon.Icon className={cn("h-4 w-4", icon.spin && "motion-safe:animate-spin")} strokeWidth={2.25} />
              </span>
            )}
            <div className={cn("grid min-w-0 flex-1 gap-0.5", icon && "pt-1")}>
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
              {action && <div className="pt-1.5">{action}</div>}
            </div>
            <ToastClose />
          </Toast>
        )
      })}
      <ToastViewport />
    </ToastProvider>
  )
}
