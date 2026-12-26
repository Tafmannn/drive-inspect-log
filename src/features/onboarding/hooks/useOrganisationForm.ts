/** An organisation's details, read and saved. One set of rules for the phone steps and the desktop page. */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";

type OrgRow = {
  id: string;
  name: string;
  legal_name: string | null;
  branding_name: string | null;
  company_number: string | null;
  vat_number: string | null;
  registered_address: string | null;
  trading_address: string | null;
  main_contact_name: string | null;
  main_contact_email: string | null;
  main_contact_phone: string | null;
  logo_url: string | null;
  primary_colour: string | null;
  status: string;
  billing_plan: string | null;
  max_users: number | null;
  notes: string | null;
};

export const EMPTY: Omit<OrgRow, "id"> = {
  name: "", legal_name: "", branding_name: "",
  company_number: "", vat_number: "",
  registered_address: "", trading_address: "",
  main_contact_name: "", main_contact_email: "", main_contact_phone: "",
  logo_url: "", primary_colour: "#0052CC",
  status: "active", billing_plan: "", max_users: null, notes: "",
};

export type OrgDetails = typeof EMPTY;

export function useOrganisationForm(orgId: string) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** Null until the saved details have been read, so blanks are never saved over them. */
  const [saved, setSaved] = useState<OrgDetails | null>(null);
  const [state, setState] = useState<"ready" | "failed" | "gone">("ready");
  const [data, setData] = useState<typeof EMPTY>(EMPTY);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: o, error } = await supabase
        .from("organisations")
        .select("*")
        .eq("id", orgId)
        .maybeSingle();
      if (error) throw error;
      if (o) {
        const read: OrgDetails = {
          name: o.name ?? "",
          legal_name: o.legal_name ?? "",
          branding_name: o.branding_name ?? "",
          company_number: o.company_number ?? "",
          vat_number: o.vat_number ?? "",
          registered_address: o.registered_address ?? "",
          trading_address: o.trading_address ?? "",
          main_contact_name: o.main_contact_name ?? "",
          main_contact_email: o.main_contact_email ?? "",
          main_contact_phone: o.main_contact_phone ?? "",
          logo_url: o.logo_url ?? "",
          primary_colour: o.primary_colour ?? "#0052CC",
          status: o.status ?? "active",
          billing_plan: o.billing_plan ?? "",
          max_users: o.max_users ?? null,
          notes: o.notes ?? "",
        };
        setData(read);
        setSaved(read);
      }
      setState(o ? "ready" : "gone");
    } catch (e) {
      setState("failed");
      toast({ title: "Failed to load organisation", description: String((e as Error).message ?? e), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  const set = useCallback(<K extends keyof typeof EMPTY>(k: K, v: typeof EMPTY[K]) => {
    setData(prev => ({ ...prev, [k]: v }));
  }, []);

  const persist = useCallback(async (): Promise<boolean> => {
    if (!saved) {
      toast({ title: "Save failed", description: "The saved details didn't load, so nothing was changed. Reload the page and try again.", variant: "destructive" });
      return false;
    }
    setSaving(true);
    try {
      const { error } = await supabase
        .from("organisations")
        .update(data as never)
        .eq("id", orgId);
      if (error) throw error;
      setSaved(data);
      return true;
    } catch (e) {
      toast({ title: "Save failed", description: String((e as Error).message ?? e), variant: "destructive" });
      return false;
    } finally {
      setSaving(false);
    }
  }, [data, orgId, saved]);

  return { loading, saving, state, data, saved, set, setData, persist, load };
}
