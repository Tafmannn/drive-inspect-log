import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/** Goes to the part of the page the address asks for, once it is there. */
export function useGoToHash(ready: boolean) {
  const { hash } = useLocation();
  useEffect(() => {
    if (!ready || !hash) return;
    const part = document.getElementById(hash.slice(1));
    part?.scrollIntoView?.({ block: "start" });
    part?.querySelector('input[type="date"]')?.parentElement?.querySelector("input")?.focus({ preventScroll: true });
  }, [ready, hash]);
}
