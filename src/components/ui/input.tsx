import * as React from "react"

import { cn } from "@/lib/utils"

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, inputMode, ...props }, ref) => {
    // A keyboard hint, not validation: keep the native type, step and value
    // semantics. Explicit field-level hints win (e.g. decimal money fields).
    const step = Number(props.step)
    const allowsFraction = props.step === "any" || (Number.isFinite(step) && !Number.isInteger(step))
    const defaultInputMode: React.ComponentProps<"input">["inputMode"] =
      type === "tel" ? "tel"
      : type === "email" ? "email"
      : type === "url" ? "url"
      : type === "number" ? (allowsFraction ? "decimal" : "numeric")
      : undefined

    return (
      <input
        type={type}
        inputMode={inputMode ?? defaultInputMode}
        className={cn(
          "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive md:text-sm",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
