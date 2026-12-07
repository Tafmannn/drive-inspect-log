/**
 * Non-blocking "Did you mean …?" hint under an email input. Never changes
 * the value by itself: the suggestion is applied only when the user clicks.
 */
import { suggestEmailCorrection } from "@/lib/emailTypo";

export function EmailTypoHint({ value, onAccept }: { value: string | null | undefined; onAccept: (email: string) => void }) {
  const suggestion = value ? suggestEmailCorrection(value) : null;
  if (!suggestion) return null;
  return (
    <p className="text-xs text-amber-700 dark:text-amber-400" role="status" data-testid="email-typo-suggestion">
      Did you mean <span className="font-medium break-all">{suggestion}</span>?{" "}
      <button type="button" className="underline underline-offset-2 font-medium" onClick={() => onAccept(suggestion)}>
        Use this address
      </button>
    </p>
  );
}
