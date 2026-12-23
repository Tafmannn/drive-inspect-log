import * as React from "react"

import { cn } from "@/lib/utils"
import { DateInput } from "@/components/ui/date-input"

type InputProps = React.ComponentProps<"input">

// A keyboard hint, not validation: keep the native type, step and value
// semantics. Explicit field-level hints win (e.g. decimal money fields).
function defaultKeyboard(type: InputProps["type"], step: InputProps["step"]): InputProps["inputMode"] {
  switch (type) {
    case "tel": return "tel"
    case "email": return "email"
    case "url": return "url"
    case "number": {
      const numericStep = Number(step)
      const allowsFraction = step === "any" || (Number.isFinite(numericStep) && !Number.isInteger(numericStep))
      return allowsFraction ? "decimal" : "numeric"
    }
    default: return undefined
  }
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, inputMode, ...props }, ref) => {
    // Browsers show dates in the computer's region format; ours always read DD/MM/YYYY.
    if (type === "date") return <DateInput ref={ref} className={className} {...props} />
    return (
      <input
        type={type}
        inputMode={inputMode ?? defaultKeyboard(type, props.step)}
        className={cn(
          "flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive md:text-sm",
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
