/** Everything the Movex screens read and change. Changes go through the database functions in 20261230230000_movex_intake.sql. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchPricingByJobId } from "@/lib/jobPricingApi";
import { invalidateForEvent } from "@/lib/mutationEvents";
import { ukToday } from "@/lib/collectionDate";
import type { Job } from "@/lib/types";
import { movexErrorText } from "../lib/movexMoney";

export const MOVEX_KEY = ["movex"] as const;

export interface MovexSettings { client_id: string; fee_percent: number; fee_vat_percent: number; intake_key_set_at: string | null; last_received_at: string | null }
export interface LinkedJob { id: string; external_job_number: string | null; vehicle_reg: string; status: string; is_hidden: boolean }
export interface MovexJob {
  id: string; movex_job_id: string; job_id: string | null; return_job_id: string | null; username: string | null; movement_type: string | null;
  from_postcode: string | null; to_postcode: string | null; collection_date: string | null; delivery_date: string | null; miles: number | null;
  has_release_note: boolean; agreed_price: number | null; fee_amount: number | null; fee_vat_amount: number | null; net_price: number | null; cancelled_at: string | null;
  job: LinkedJob | null; return_job: LinkedJob | null;
  /** The price on each job in Axentra. */
  price: number | null; returnPrice: number | null;
}
export interface MovexInvoiceRow {
  id: string; invoice_number: string; movex_job_id: string; invoice_date: string; paid_at: string; collection_date: string | null; regs: string[]; gross: number; fee_amount: number; fee_vat_amount: number;
  net_paid: number; pdf_path: string; status: "needs_check" | "recorded" | "dismissed"; reason: string | null; invoice_id: string | null;
}
export interface MovexProblem { message_id: string; subject: string; reason: string; received_at: string }

// These tables are newer than the generated types.
const from = (table: string) => supabase.from(table as never);
const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(movexErrorText(error.message));
  return data as T;
};
const rows = <T,>(r: { data: unknown; error: { message: string } | null }): T => {
  if (r.error) throw new Error(movexErrorText(r.error.message));
  return r.data as T;
};

const JOB = "id, external_job_number, vehicle_reg, status, is_hidden";
const MOVEX_JOB = `id, movex_job_id, job_id, return_job_id, username, movement_type, from_postcode, to_postcode, collection_date, delivery_date, miles, has_release_note, agreed_price, fee_amount, fee_vat_amount, net_price, cancelled_at, job:jobs!movex_jobs_job_id_fkey(${JOB}), return_job:jobs!movex_jobs_return_job_id_fkey(${JOB})`;

async function withPrices(list: Omit<MovexJob, "price" | "returnPrice">[]): Promise<MovexJob[]> {
  const prices = await fetchPricingByJobId(list.flatMap((m) => [m.job_id, m.return_job_id]).filter((id): id is string => !!id));
  const price = (id: string | null) => { const p = id ? prices.get(id)?.total_price : null; return p == null ? null : Number(p); };
  return list.map((m) => ({ ...m, price: price(m.job_id), returnPrice: price(m.return_job_id) }));
}

export function useMovexSettings() {
  return useQuery({
    queryKey: [...MOVEX_KEY, "settings"],
    queryFn: async () => rows<MovexSettings | null>(await from("movex_settings").select("client_id, fee_percent, fee_vat_percent, intake_key_set_at, last_received_at").maybeSingle()),
    staleTime: 30_000,
  });
}

export function useMovexJobs() {
  return useQuery({
    queryKey: [...MOVEX_KEY, "jobs"],
    queryFn: async () => withPrices(rows(await from("movex_jobs").select(MOVEX_JOB).order("collection_date", { ascending: false }).limit(200))),
    staleTime: 20_000, refetchOnWindowFocus: true,
  });
}

/** Accepted jobs that still need a person: a draft to finish, or a current one to match to a job. */
export function needsFinishing(m: MovexJob, today: string = ukToday()): boolean {
  if (m.cancelled_at) return false;
  if (m.job) return m.job.status === "draft" && !m.job.is_hidden;
  return !!m.from_postcode && !isPastUnmatched(m, today);
}
/** Accepted a while ago and never found in Axentra. Listed on its own so it can be matched, or left. */
export const isPastUnmatched = (m: MovexJob, today: string = ukToday()) =>
  !m.job_id && !!m.from_postcode && !m.cancelled_at && !!m.collection_date && m.collection_date < today;

export function useMovexJob(id: string) {
  return useQuery({
    queryKey: [...MOVEX_KEY, "job", id],
    queryFn: async () => {
      const found = rows<Omit<MovexJob, "price" | "returnPrice"> | null>(await from("movex_jobs").select(MOVEX_JOB).eq("id", id).maybeSingle());
      if (!found) return null;
      const [movex] = await withPrices([found]);
      const ids = [movex.job_id, movex.return_job_id].filter((x): x is string => !!x);
      const full = ids.length ? rows<Job[]>(await supabase.from("jobs").select("*").in("id", ids)) : [];
      return { movex, job: full.find((j) => j.id === movex.job_id) ?? null, returnJob: full.find((j) => j.id === movex.return_job_id) ?? null };
    },
    // What is typed on this page must not be replaced under the person typing.
    refetchOnWindowFocus: false, staleTime: Infinity, gcTime: 0,
  });
}

export function useMovexInvoices() {
  return useQuery({
    queryKey: [...MOVEX_KEY, "invoices"],
    queryFn: async () => rows<MovexInvoiceRow[]>(await from("movex_invoices")
      .select("id, invoice_number, movex_job_id, invoice_date, paid_at, collection_date, regs, gross, fee_amount, fee_vat_amount, net_paid, pdf_path, status, reason, invoice_id")
      .neq("status", "dismissed").order("invoice_date", { ascending: false }).order("invoice_number", { ascending: false }).limit(200)),
    staleTime: 20_000, refetchOnWindowFocus: true,
  });
}

export function useMovexProblems() {
  return useQuery({
    queryKey: [...MOVEX_KEY, "problems"],
    queryFn: async () => rows<MovexProblem[]>(await from("movex_problems").select("message_id, subject, reason, received_at").order("received_at", { ascending: false }).limit(50)),
    staleTime: 30_000,
  });
}

export interface JobChoice { id: string; external_job_number: string | null; vehicle_reg: string; pickup_postcode: string; delivery_postcode: string; job_date: string | null; status: string }

/** Jobs for the Movex client around a date, newest first, to match by hand. */
export function useJobChoices(clientId: string | undefined, around: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [...MOVEX_KEY, "choices", clientId, around], enabled: enabled && !!clientId && !!around,
    queryFn: async () => {
      const day = (n: number) => new Date(new Date(`${around}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
      const [jobs, linked] = await Promise.all([
        supabase.from("jobs").select("id, external_job_number, vehicle_reg, pickup_postcode, delivery_postcode, job_date, status, created_at")
          .eq("client_id", clientId!).eq("is_hidden", false).eq("is_test", false).not("status", "in", "(cancelled,archived,failed,draft)")
          .or(`and(job_date.gte.${day(-10)},job_date.lte.${day(14)}),and(job_date.is.null,created_at.gte.${day(-10)},created_at.lte.${day(14)})`)
          .order("created_at", { ascending: false }).limit(60),
        from("movex_jobs").select("job_id, return_job_id").limit(2000),
      ]);
      const taken = new Set(rows<{ job_id: string | null; return_job_id: string | null }[]>(linked).flatMap((l) => [l.job_id, l.return_job_id]));
      return rows<JobChoice[]>(jobs).filter((j) => !taken.has(j.id));
    },
  });
}

export async function openMovexPdf(path: string) {
  const { data, error } = await supabase.storage.from("invoice-pdfs").createSignedUrl(path, 300);
  if (error || !data?.signedUrl) throw new Error("The PDF couldn't be opened. Try again.");
  return data.signedUrl;
}

export type StopFields = Record<`${"pickup" | "delivery"}_${"contact_name" | "contact_phone" | "company" | "address_line1" | "address_line2" | "city" | "postcode"}`, string>;
export type CarFields = Record<"vehicle_reg" | "vehicle_make" | "vehicle_model" | "vehicle_colour" | "vehicle_fuel_type", string>;
export type DraftFields = StopFields & CarFields & { job_date: string; earliest_delivery_date: string; job_notes: string };

export const movexActions = {
  saveSettings: (v: { clientId: string; fee: number; vat: number }) => rpc<void>("movex_save_settings", { p_client_id: v.clientId, p_fee_percent: v.fee, p_fee_vat_percent: v.vat }),
  newKey: () => rpc<string>("movex_new_intake_key"),
  stop: () => rpc<void>("movex_stop_intake"),
  link: (v: { id: string; jobId: string | null; returnJobId?: string | null }) => rpc<void>("movex_link_job", { p_id: v.id, p_job_id: v.jobId, p_return_job_id: v.returnJobId ?? null }),
  saveDraft: (v: { id: string; job: DraftFields; returnCar: CarFields | null; price: number | null; ready: boolean; seen: string }) =>
    rpc<string>("movex_save_draft", { p_id: v.id, p_job: v.job, p_return: v.returnCar, p_price: v.price, p_ready: v.ready, p_seen: v.seen }),
  confirmInvoice: (v: { id: string; jobId?: string | null; returnJobId?: string | null }) => rpc<string | null>("movex_confirm_invoice", { p_id: v.id, p_job_id: v.jobId ?? null, p_return_job_id: v.returnJobId ?? null }),
  dismissInvoice: (id: string) => rpc<void>("movex_dismiss_invoice", { p_id: id }),
  usePrice: (id: string) => rpc<void>("movex_use_movex_price", { p_id: id }),
  clearProblem: async (messageId: string) => { rows(await from("movex_problems").delete().eq("message_id", messageId)); },
};

export function useMovexAction<A, R>(run: (args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: MOVEX_KEY });
      invalidateForEvent(qc, "job_status_changed");
      invalidateForEvent(qc, "invoice_created");
    },
  });
}
