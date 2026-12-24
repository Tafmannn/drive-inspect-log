import { useTheme } from "next-themes"
import { Toaster as Sonner, toast } from "sonner"

type ToasterProps = React.ComponentProps<typeof Sonner>

// Sonner has no callers today (all notifications use the Radix Toaster). It is
// kept mounted for compatibility and styled to the same standard — top placement,
// neutral card, semantic border, permanent close — so the two can never diverge.
// See docs/visual-refinement/NOTIFICATION_STANDARD.md.
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      position="top-right"
      closeButton
      offset="max(16px, env(safe-area-inset-top))"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:rounded-xl group-[.toaster]:bg-card group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-[var(--shadow-alert)]",
          title: "group-[.toast]:font-semibold",
          description: "group-[.toast]:text-foreground/80",
          success: "group-[.toaster]:border-success-border",
          info: "group-[.toaster]:border-info-border",
          warning: "group-[.toaster]:border-warning-border",
          error: "group-[.toaster]:border-destructive-border",
          icon: "group-[.toast]:text-current",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
          closeButton: "group-[.toast]:bg-card group-[.toast]:text-foreground/60 group-[.toast]:border-border",
        },
      }}
      {...props}
    />
  )
}

export { Toaster, toast }
