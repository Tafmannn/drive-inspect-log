/** Addresses the desktop Admin pages share. */
export const USERS = "/control/admin";
export const ONBOARDING = "/admin/onboarding";

export const inAdmin = (pathname: string) => /^\/(control\/admin|admin\/(onboarding|users|timesheets))(\/|$)/.test(pathname);
export const recordHref = (id: string) => `${ONBOARDING}?record=${id}`;
export const driverHref = (userId: string, from: string) => `/admin/drivers/${userId}?from=${encodeURIComponent(from)}`;
export const driverSetUpHref = (userId: string) => `/admin/drivers/${userId}/complete`;
