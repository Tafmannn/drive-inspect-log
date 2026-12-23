import { useEffect, useRef } from "react";
import { pushBackLayer } from "@/lib/backStack";

/** `steps` Back presses each call `onBack` before the page is left. */
export function useBackSteps(steps: number, onBack: () => boolean | void, guard = false): void {
  const handler = useRef(onBack);
  handler.current = onBack;
  const releases = useRef<Array<() => void>>([]);

  useEffect(() => {
    const open = releases.current;
    while (open.length < steps) {
      open.push(pushBackLayer(() => {
        if (handler.current() === false) return false;
        open.pop();
      }, guard));
    }
    while (open.length > steps) open.pop()!();
  }, [steps, guard]);

  useEffect(() => {
    const open = releases.current;
    return () => { while (open.length) open.pop()!(); };
  }, []);
}

/**
 * Put inside a Radix dialog's Content: Back closes it exactly as Escape would,
 * so a dialog that refuses Escape (busy saving) also refuses Back.
 */
export function BackClosesDialog() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let release = () => {};
    let recheck: ReturnType<typeof setTimeout> | undefined;
    const isOpen = () => marker.current?.closest("[role=dialog],[role=alertdialog]")?.getAttribute("data-state") === "open";
    const register = () => {
      release = pushBackLayer(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        // Still open: it refused, or Escape closed a menu inside it.
        recheck = setTimeout(() => { if (isOpen()) register(); }, 50);
      });
    };
    register();
    return () => { clearTimeout(recheck); release(); };
  }, []);
  return <span ref={marker} hidden />;
}
