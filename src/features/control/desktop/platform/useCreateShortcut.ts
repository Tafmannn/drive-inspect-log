/** True when a link asked for the "new" form to be open. Used once, so a refresh or Back does not open it again. */
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export function useCreateShortcut(): boolean {
  const location = useLocation();
  const navigate = useNavigate();
  const [open] = useState(() => (location.state as { openCreate?: boolean } | null)?.openCreate === true);
  useEffect(() => {
    const state = location.state as { openCreate?: boolean } | null;
    if (state?.openCreate) void navigate(location.pathname + location.search + location.hash, { replace: true, state: { ...state, openCreate: false } });
  }, [location, navigate]);
  return open;
}
