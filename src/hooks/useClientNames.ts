import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** Client names by id, for lists that only hold the id. Undefined until read, or if it couldn't be. */
export function useClientNames(needed: boolean): ReadonlyMap<string, string> | undefined {
  return useQuery({
    queryKey: ["control", "clients", "names"], enabled: needed, staleTime: 300_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("id, name, company");
      if (error) throw error;
      return new Map((data ?? []).map((c) => [c.id, c.company?.trim() || c.name] as const));
    },
  }).data;
}
