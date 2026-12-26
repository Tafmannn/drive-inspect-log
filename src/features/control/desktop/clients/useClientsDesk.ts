/** What the desktop Clients pages load. Each list keeps its own error, so a page can say what is missing. */
import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useClients } from "@/hooks/useClients";
import { useReadyToBill } from "@/features/invoicing/hooks/useReadyToBill";
import type { ClientRateCardRow } from "@/lib/clientApi";
import { useToday, type Missing } from "../platform/usePlatform";
import { byClientNeed, clientLine, owedByClient, type ClientRow, type UnpaidInvoice } from "./clients";

const LIMIT = 1000; // the most the database returns at once

function useUnpaidInvoices() {
  return useQuery({
    // Under ["invoicing"], so sending, paying or cancelling an invoice refreshes what is owed.
    queryKey: ["invoicing", "unpaid-by-client"],
    queryFn: async () => {
      const { data, error } = await supabase.from("invoices").select("client_id, status, document_type, total, due_date").eq("status", "sent").eq("is_test", false).order("due_date", { ascending: true }).limit(LIMIT);
      if (error) throw error;
      return (data ?? []).map((i) => ({ ...i, total: Number(i.total ?? 0) })) as UnpaidInvoice[];
    },
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function useClientsDesk() {
  const { today } = useToday();
  const clients = useClients({ includeArchived: true });
  const unpaid = useUnpaidInvoices();
  const ready = useReadyToBill();
  const owed = useMemo(() => (unpaid.data ? owedByClient(unpaid.data, today) : null), [unpaid.data, today]);
  const lines = useMemo(
    () => clients.data?.map((c) => clientLine(c as unknown as ClientRow, owed?.byClient ?? null, ready.data ?? null)).sort(byClientNeed) ?? null,
    [clients.data, owed, ready.data],
  );
  const missing: Missing[] = [];
  if (unpaid.isError && !unpaid.data) missing.push({ text: "Invoices couldn't be loaded, so what each client owes isn't shown.", retry: unpaid.refetch });
  if (ready.isError && !ready.data) missing.push({ text: "Finished work couldn't be checked, so what is ready to bill isn't shown.", retry: ready.refetch });
  if (clients.isError && clients.data) missing.push({ text: "Clients couldn't be refreshed. This is the last list that loaded.", retry: clients.refetch });
  if (unpaid.data?.length === LIMIT) missing.push({ text: `Only the first ${LIMIT} unpaid invoices are counted.`, retry: unpaid.refetch });
  return {
    lines, today, missing, unattached: owed?.unattached ?? 0, unlinked: ready.data?.unlinked ?? 0,
    checked: { owed: !!owed, bill: !!ready.data },
    loading: clients.isLoading || unpaid.isLoading || ready.isLoading,
    failed: clients.isError && !clients.data, retry: clients.refetch,
  };
}

export interface ClientRecord { record: ClientRow | null; /** Undefined when it couldn't be read. */ rates: ClientRateCardRow | null | undefined }

/** One client's full record, with the rates kept apart from it. A refused read leaves the rates unknown. */
export function useClientRecord(id: string) {
  return useQuery({
    // With the client lists, so any change to a client refreshes this too.
    queryKey: ["clients", "record", id],
    queryFn: async (): Promise<ClientRecord> => {
      const { data, error } = await supabase.from("clients").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!data) return { record: null, rates: null };
      const rates = await supabase.from("client_rate_cards").select("*").eq("client_id", id).maybeSingle();
      return { record: data, rates: rates.error ? undefined : (rates.data as ClientRateCardRow | null) };
    },
    refetchOnMount: "always",
  });
}

export function useRefreshClients() {
  const qc = useQueryClient();
  return useCallback(() => Promise.all([["clients"], ["client-stats"], ["link-jobs"], ["invoicing"]].map((queryKey) => qc.invalidateQueries({ queryKey }))), [qc]);
}
