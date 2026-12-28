import { Navigate, useLocation } from "react-router-dom";

/** Keep bookmarks and links from older installed clients working. */
export function SuperAdminRedirect() {
  const { search, hash, state } = useLocation();
  return <Navigate replace to={{ pathname: "/control/super-admin", search, hash }} state={state} />;
}
