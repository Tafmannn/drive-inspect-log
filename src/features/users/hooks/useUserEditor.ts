/**
 * One person's details while they are being edited, and every change that can be
 * made to them. Shared by the touch editor (UserDetailEditor) and the desktop
 * person page, so both save the same fields the same way.
 */
import { useEffect, useState } from "react";
import {
  useUserDetail, useUpdateProfile, useUpdateDriverProfile, useSetUserRole,
  useActivateUser, useSuspendUser, useReactivateUser, useArchiveDriver, useRestoreDriver,
  useResendInvite,
} from "@/hooks/useUserManagement";
import type { UserProfile } from "@/lib/userLifecycleApi";

export const detailsOf = (user: UserProfile) => ({
  first_name: user.first_name ?? "",
  last_name: user.last_name ?? "",
  display_name: user.display_name ?? "",
  phone: user.phone ?? "",
  internal_notes: user.internal_notes ?? "",
});

export function driverDetailsOf(user: UserProfile): Record<string, string> {
  const dp = user.driver_profiles?.[0];
  if (!dp) return {};
  return {
    full_name: dp.full_name ?? "",
    licence_number: dp.licence_number ?? "",
    licence_expiry: dp.licence_expiry ?? "",
    date_of_birth: dp.date_of_birth ?? "",
    address_line1: dp.address_line1 ?? "",
    address_line2: dp.address_line2 ?? "",
    city: dp.city ?? "",
    postcode: dp.postcode ?? "",
    emergency_contact_name: dp.emergency_contact_name ?? "",
    emergency_contact_phone: dp.emergency_contact_phone ?? "",
    trade_plate_number: dp.trade_plate_number ?? "",
    employment_type: dp.employment_type ?? "contractor",
    notes: dp.notes ?? "",
    phone: dp.phone ?? "",
  };
}

export function useUserEditor(userId: string) {
  const detail = useUserDetail(userId);
  const user = detail.data;
  const update = useUpdateProfile();
  const updateDriver = useUpdateDriverProfile();
  const setUserRole = useSetUserRole();
  const activate = useActivateUser();
  const suspend = useSuspendUser();
  const reactivate = useReactivateUser();
  const archive = useArchiveDriver();
  const restore = useRestoreDriver();
  const resendInvite = useResendInvite();

  const [form, setForm] = useState({ first_name: "", last_name: "", display_name: "", phone: "", internal_notes: "" });
  const [driverForm, setDriverForm] = useState<Record<string, string>>({});
  const [selectedRole, setSelectedRole] = useState("");

  // Each part is refilled only when its own saved values change, so saving one
  // part does not throw away what is still being typed in another.
  const details = user && JSON.stringify([user.auth_user_id, detailsOf(user)]);
  const driverDetails = user && JSON.stringify([user.auth_user_id, driverDetailsOf(user)]);
  useEffect(() => { if (details) setForm(JSON.parse(details)[1]); }, [details]);
  useEffect(() => { if (driverDetails) setDriverForm(JSON.parse(driverDetails)[1]); }, [driverDetails]);
  useEffect(() => { if (user?.role) setSelectedRole(user.role); }, [user?.auth_user_id, user?.role]);

  return {
    detail, user, form, setForm, driverForm, selectedRole, setSelectedRole,
    setDriverField: (key: string, value: string) => setDriverForm((f) => ({ ...f, [key]: value })),
    save: () => update.mutate({ userId, fields: form }),
    saveDriver: () => updateDriver.mutate({ userId, fields: driverForm }),
    update, updateDriver, setUserRole, activate, suspend, reactivate, archive, restore, resendInvite,
    busy: [update, updateDriver, setUserRole, activate, suspend, reactivate, archive, restore].some((m) => m.isPending),
  };
}
