import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast"

export function Toaster() {
  const { toasts } = useToast()

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, ...props }) {
        return (
          <Toast key={id} {...props}>
            {props.variant === "destructive" && (
              <CircleAlert aria-hidden className="h-8 w-8 shrink-0 rounded-full bg-danger-soft p-1.5 text-destructive" />
            )}
            {props.variant === "success" && (
              <CircleCheck aria-hidden className="h-8 w-8 shrink-0 rounded-full bg-success-soft p-1.5 text-success" />
            )}
            {props.variant === "warning" && (
              <TriangleAlert aria-hidden className="h-8 w-8 shrink-0 rounded-full bg-warning-soft p-1.5 text-warning" />
            )}
            <div className="grid min-w-0 flex-[1_1_10rem] gap-1 [overflow-wrap:anywhere]">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
            </div>
            {action}
            <ToastClose />
          </Toast>
        )
      })}
      <ToastViewport />
    </ToastProvider>
  )
}
