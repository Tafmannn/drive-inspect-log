/**
 * DateInput: a date field that always reads DD/MM/YYYY.
 *
 * A browser's own date box follows the computer's region setting (a US-region
 * Mac shows 12/24/2026) and a page cannot change that. So the visible box is a
 * text field in UK format, and the real `<input type="date">` sits invisibly
 * behind the calendar button. The real input still owns the value: `name`,
 * FormData, `e.target.value` (YYYY-MM-DD), min/max/required and the device's
 * own calendar all work exactly as they did.
 *
 * Used automatically by <Input type="date">.
 */
import * as React from "react";
import { CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";
import { parseUkDate, ukDate } from "@/lib/formatDisplay";

const INVALID = "Enter the date as DD/MM/YYYY.";

/** Adds the slashes while the user types digits, e.g. "241" → "24/1". */
function withSlashes(next: string, previous: string): string {
  if (next.length <= previous.length) return next;
  return next.replace(/^(\d{2})(\d)$/, "$1/$2").replace(/^(\d{2}\/\d{2})(\d)$/, "$1/$2");
}

export const DateInput = React.forwardRef<HTMLInputElement, Omit<React.ComponentProps<"input">, "type">>(
  ({
    className, id, name, value, defaultValue, min, max, required, disabled, readOnly, form, onChange, onBlur, onKeyDown, onFocus, autoFocus,
    placeholder = "DD/MM/YYYY", "aria-describedby": describedBy, "aria-invalid": ariaInvalid, ...textProps
  }, ref) => {
    const native = React.useRef<HTMLInputElement | null>(null);
    const textRef = React.useRef<HTMLInputElement | null>(null);
    const pickerOpen = React.useRef(false);
    const errorId = React.useId();
    const [text, setText] = React.useState(() => ukDate(String(value ?? defaultValue ?? "")));
    const [showInvalid, setShowInvalid] = React.useState(false);
    const setRefs = (el: HTMLInputElement | null) => {
      native.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    };

    // Follow the real value when something else changes it (parent state, draft
    // restore, the calendar). Half-typed text also means an empty value, so it is kept.
    // Runs every render because the DOM value can change without a prop; it settles in one pass.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    React.useLayoutEffect(() => {
      const el = native.current;
      if (!el) return;
      const actual = ukDate(el.value);
      if (el.value !== parseUkDate(text) && text !== actual) {
        setText(actual);
        setShowInvalid(false);
      }
      el.setCustomValidity(text.trim() && !parseUkDate(text) ? INVALID : "");
    });

    const setNative = (next: string) => {
      const el = native.current;
      if (!el || el.value === next) return;
      // Through the native setter so React sees a genuine change event.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, next);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };

    const openPicker = () => {
      const el = native.current;
      if (!el) return;
      pickerOpen.current = true;
      try {
        el.showPicker();
      } catch {
        // Older browsers: focusing the real field is what opens their calendar.
        el.focus();
        el.click();
      }
    };

    const invalid = showInvalid && !!text.trim() && !parseUkDate(text);
    return (
      <>
        <div
          className={cn(
            "relative flex h-10 w-full items-center rounded-md border border-input bg-card px-3 py-2 text-base ring-offset-background focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 md:text-sm",
            disabled && "cursor-not-allowed opacity-50",
            (invalid || ariaInvalid === true || ariaInvalid === "true") && "border-destructive",
            className,
          )}
        >
          <input
            {...textProps}
            ref={textRef}
            id={id}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={10}
            placeholder={placeholder}
            value={text}
            disabled={disabled}
            readOnly={readOnly}
            autoFocus={autoFocus}
            aria-required={required || undefined}
            aria-invalid={invalid || ariaInvalid}
            aria-describedby={[describedBy, invalid ? errorId : null].filter(Boolean).join(" ") || undefined}
            className="min-w-0 flex-1 border-0 bg-transparent p-0 tabular-nums outline-none [font-size:inherit] placeholder:text-muted-foreground disabled:cursor-not-allowed"
            onFocus={onFocus}
            onKeyDown={onKeyDown}
            onChange={(e) => {
              const next = withSlashes(e.target.value, text);
              setText(next);
              setNative(parseUkDate(next));
            }}
            onBlur={(e) => {
              const parsed = parseUkDate(text);
              if (parsed) setText(ukDate(parsed));
              setShowInvalid(!parsed);
              onBlur?.(e);
            }}
          />
          <button
            type="button"
            disabled={disabled || readOnly}
            aria-label="Open calendar"
            onClick={openPicker}
            className="relative -mr-2 grid h-full min-h-6 w-9 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CalendarDays className="h-4 w-4" aria-hidden />
          </button>
          <input
            ref={setRefs}
            type="date"
            tabIndex={-1}
            aria-hidden
            name={name}
            form={form}
            value={value}
            defaultValue={defaultValue}
            min={min}
            max={max}
            required={required}
            disabled={disabled}
            readOnly={readOnly}
            onChange={(e) => {
              onChange?.(e);
              // Uncontrolled fields: nothing else re-renders to pick this up.
              if (e.target.value) setText(ukDate(e.target.value));
            }}
            // Validation and "jump to the first error" focus the real field: send them to the visible one.
            onFocus={() => { if (!pickerOpen.current) textRef.current?.focus(); }}
            onBlur={() => { pickerOpen.current = false; }}
            className="pointer-events-none absolute bottom-0 right-0 h-full w-9 opacity-0"
          />
        </div>
        {invalid && <p id={errorId} className="mt-1 text-xs text-destructive">{INVALID}</p>}
      </>
    );
  },
);
DateInput.displayName = "DateInput";
