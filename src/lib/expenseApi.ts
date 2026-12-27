import { supabase } from '@/integrations/supabase/client';
import { getOrgId } from './orgHelper';

export const EXPENSE_CATEGORIES = [
  'Fuel',
  'Tolls',
  'Parking',
  'Congestion/ULEZ/CAZ',
  'Car Wash / Valet',
  'Maintenance / Tyres',
  'Accommodation',
  'Food & Drink',
  'Train',
  'Coach',
  'Bus / Underground',
  'Taxi',
  'Public Transport',
  'Misc / Other',
] as const;

export type ExpenseCategory = typeof EXPENSE_CATEGORIES[number];

/** Categories offered for new choices. "Public Transport" was split into its four kinds, so it only shows where it is already used. */
export const expenseCategoryOptions = (used: readonly string[] = []): string[] =>
  EXPENSE_CATEGORIES.filter((c) => c !== 'Public Transport' || used.includes(c));

export const POD_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Fuel',
  'Tolls',
  'Parking',
  'Congestion/ULEZ/CAZ',
  'Car Wash / Valet',
  'Maintenance / Tyres',
  'Accommodation',
  'Food & Drink',
  'Train',
  'Coach',
  'Bus / Underground',
  'Taxi',
  'Public Transport',
];

export type ExpenseFunding = "driver_personal" | "company_card" | "company_account" | "customer" | "third_party" | "unknown";
export interface Expense {
  funded_by?: ExpenseFunding;
  id: string;
  job_id: string;
  date: string;
  time: string | null;
  amount: number;
  currency: string;
  category: string;
  label: string | null;
  notes: string | null;
  driver_id: string | null;
  billable_on_pod: boolean;
  created_at: string;
  updated_at: string;
  /** Who was paid (e.g. "Shell M1 J28"). */
  supplier?: string | null;
  /** VAT included in `amount`, as shown on the receipt. */
  vat_amount?: number | null;
}

/**
 * supplier / vat_amount are only sent when the caller actually supplies
 * them, so the everyday "log an expense" path never depends on those
 * columns being present.
 */
function expenseExtras(input: { supplier?: string | null; vat_amount?: number | null }) {
  return {
    ...(input.supplier !== undefined ? { supplier: input.supplier } : {}),
    ...(input.vat_amount !== undefined ? { vat_amount: input.vat_amount } : {}),
  };
}

interface ExpenseReceipt {
  id: string;
  expense_id: string;
  url: string;
  thumbnail_url: string | null;
  backend: string;
  backend_ref: string | null;
  created_at: string;
}

export interface ExpenseWithReceipts extends Expense {
  receipts: ExpenseReceipt[];
}

export interface ExpenseWithJob extends Expense {
  receipts: ExpenseReceipt[];
  job_reg?: string;
  job_number?: string;
}

// ─── Queries ──────────────────────────────────────────────────────────

export async function listExpenses(filters?: {
  jobId?: string;
  category?: string;
  dateFrom?: string;
  dateTo?: string;
  /**
   * Narrow to one driver's expenses (the `driver_id` column). Not needed to keep a
   * driver's list private: the `expenses` RLS policy already limits a driver to
   * expenses on jobs assigned to them. NOTE: nothing sets `driver_id` today, so this
   * returns nothing for existing expenses; don't use it for a driver's own list.
   */
  driverId?: string;
}): Promise<ExpenseWithJob[]> {
  let query = supabase
    .from('expenses')
    .select('*')
    .eq('is_hidden', false)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false });

  if (filters?.jobId) query = query.eq('job_id', filters.jobId);
  if (filters?.category) query = query.eq('category', filters.category);
  if (filters?.dateFrom) query = query.gte('date', filters.dateFrom);
  if (filters?.dateTo) query = query.lte('date', filters.dateTo);
  if (filters?.driverId) query = query.eq('driver_id', filters.driverId);

  const { data, error } = await query;
  if (error) throw error;

  const expenses = (data ?? []) as Expense[];
  const expenseIds = expenses.map(e => e.id);
  let receipts: ExpenseReceipt[] = [];
  if (expenseIds.length > 0) {
    const { data: rData, error: rErr } = await supabase
      .from('expense_receipts')
      .select('*')
      .in('expense_id', expenseIds);
    if (rErr) throw rErr;
    receipts = (rData ?? []) as ExpenseReceipt[];
  }

  const jobIds = [...new Set(expenses.map(e => e.job_id))];
  const jobMap: Record<string, { reg: string; num: string }> = {};
  if (jobIds.length > 0) {
    const { data: jobs, error: jErr } = await supabase
      .from('jobs')
      .select('id, vehicle_reg, external_job_number')
      .in('id', jobIds);
    if (jErr) throw jErr;
    for (const j of jobs ?? []) {
      jobMap[j.id] = { reg: j.vehicle_reg, num: j.external_job_number || '' };
    }
  }

  return expenses.map(e => ({
    ...e,
    receipts: receipts.filter(r => r.expense_id === e.id),
    job_reg: jobMap[e.job_id]?.reg,
    job_number: jobMap[e.job_id]?.num,
  }));
}

export async function getExpensesForJob(jobId: string): Promise<ExpenseWithReceipts[]> {
  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .eq('job_id', jobId)
    .eq('is_hidden', false)
    .order('date', { ascending: false });
  if (error) throw error;
  const expenses = (data ?? []) as Expense[];

  const expenseIds = expenses.map(e => e.id);
  let receipts: ExpenseReceipt[] = [];
  if (expenseIds.length > 0) {
    const { data: rData, error: rErr } = await supabase
      .from('expense_receipts')
      .select('*')
      .in('expense_id', expenseIds);
    if (rErr) throw rErr;
    receipts = (rData ?? []) as ExpenseReceipt[];
  }

  return expenses.map(e => ({
    ...e,
    receipts: receipts.filter(r => r.expense_id === e.id),
  }));
}

// ─── Create / Update ─────────────────────────────────────────────────

export async function createExpense(input: {
  funded_by?: ExpenseFunding;
  requestId?: string;
  job_id: string;
  date: string;
  time?: string | null;
  amount: number;
  currency?: string;
  category: string;
  label?: string | null;
  notes?: string | null;
  driver_id?: string | null;
  supplier?: string | null;
  vat_amount?: number | null;
}): Promise<Expense> {
  const orgId = await getOrgId();
  // The driver's read policy looks up the saved row. INSERT ... RETURNING
  // runs too early for that lookup. Read separately under the same RLS.
  const id = input.requestId ?? crypto.randomUUID();
  const { error: insertError } = await supabase
    .from('expenses')
    .insert({
      id,
      job_id: input.job_id,
      ...(input.funded_by ? { funded_by: input.funded_by } : {}),
      date: input.date,
      time: input.time ?? null,
      amount: input.amount,
      currency: input.currency ?? 'GBP',
      category: input.category,
      label: input.label ?? null,
      notes: input.notes ?? null,
      driver_id: input.driver_id ?? null,
      org_id: orgId,
      ...expenseExtras(input),
    });
  // A lost acknowledgement can cause a repeat of the same draft ID.
  if (insertError && insertError.code !== '23505') throw insertError;
  const { data, error } = await supabase.from('expenses')
    .select()
    .eq('id', id)
    .eq('job_id', input.job_id)
    .eq('org_id', orgId)
    .single();
  if (error) throw error;
  if (insertError && ((input.funded_by && (data as Expense).funded_by !== input.funded_by) || data.currency !== (input.currency ?? "GBP") || Number(data.amount) !== input.amount || data.category !== input.category ||
      data.date !== input.date || (data.time ?? '').slice(0, 5) !== (input.time ?? '').slice(0, 5) ||
      (data.label ?? null) !== (input.label ?? null) || (data.notes ?? null) !== (input.notes ?? null) ||
      (data.supplier ?? null) !== (input.supplier ?? null) ||
      (data.vat_amount ?? null) !== (input.vat_amount ?? null))) {
    throw new Error('EXPENSE_DRAFT_CONFLICT');
  }
  return data as Expense;
}

export async function updateExpense(input: {
  id: string;
  date?: string;
  time?: string | null;
  amount?: number;
  currency?: string;
  category?: string;
  label?: string | null;
  notes?: string | null;
  supplier?: string | null;
  vat_amount?: number | null;
}): Promise<Expense> {
  const { id, ...fields } = input;
  const { data, error } = await supabase
    .from('expenses')
    .update(fields)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data as Expense;
}

// ─── Delete ──────────────────────────────────────────────────────────

export async function deleteExpense(id: string): Promise<void> {
  const { error } = await supabase.from('expenses').delete().eq('id', id);
  if (error) throw error;
}

export async function deleteReceipt(id: string): Promise<void> {
  const { error } = await supabase.from('expense_receipts').delete().eq('id', id);
  if (error) throw error;
}

// ─── Receipts ────────────────────────────────────────────────────────

export async function uploadReceipt(expenseId: string, file: File, receiptId: string = crypto.randomUUID()): Promise<void> {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const path = `${expenseId}/${receiptId}.${ext}`;
  const lookup = async () => {
    const { data, error } = await supabase.from("expense_receipts").select("id, expense_id, backend_ref").eq("id", receiptId).maybeSingle();
    if (error) throw error;
    if (data && (data.expense_id !== expenseId || data.backend_ref !== path)) throw new Error("Receipt reference conflict.");
    return !!data;
  };
  // Stable receipt primary key + storage path make interrupted retries safe.
  if (await lookup()) return;

  const { error: uploadErr } = await supabase.storage.from('expense-receipts').upload(path, file);
  if (uploadErr && !/^(409|Duplicate)$/.test(String((uploadErr as { statusCode?: string }).statusCode ?? "")) &&
      !/already exists|duplicate/i.test(uploadErr.message)) throw new Error(`Receipt upload failed: ${uploadErr.message}`);

  // Bucket is private — build a signed or authenticated URL
  const { data: signedData, error: signErr } = await supabase.storage
    .from('expense-receipts')
    .createSignedUrl(path, 60 * 60 * 24 * 365); // 1 year
  const url = signedData?.signedUrl;
  if (signErr || !url) throw new Error('Failed to generate receipt URL');

  const { error: insertErr } = await supabase.from('expense_receipts').insert({
    id: receiptId,
    expense_id: expenseId,
    url,
    backend: 'supabase',
    backend_ref: path,
  });
  if (insertErr && !(insertErr.code === "23505" && await lookup())) throw new Error(`Receipt record failed: ${insertErr.message}`);
}

// ─── Totals ──────────────────────────────────────────────────────────

export async function getExpenseTotals() {
  const { data, error } = await supabase
    .from('expenses')
    .select('amount, date');
  if (error) throw error;

  const rows = data ?? [];
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const weekAgo = new Date(now);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekStr = weekAgo.toISOString().slice(0, 10);
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

  let today = 0, thisWeek = 0, thisMonth = 0, total = 0;
  for (const row of rows) {
    const amt = Number(row.amount) || 0;
    total += amt;
    if (row.date >= todayStr) today += amt;
    if (row.date >= weekStr) thisWeek += amt;
    if (row.date >= monthStart) thisMonth += amt;
  }

  return { total, count: rows.length, today, thisWeek, thisMonth };
}

// ─── CSV Export ──────────────────────────────────────────────────────

export async function exportExpensesCsv(): Promise<void> {
  const expenses = await listExpenses();
  const headers = [
    "Job Number", "Registration", "Date", "Time", "Category",
    "Label", "Amount", "Currency", "Notes", "Driver", "Receipts",
  ];

  function esc(v: string | null | undefined) {
    if (v == null) return "";
    const s = String(v);
    return s.includes(",") || s.includes('"') || s.includes("\n")
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  }

  const rows = expenses.map((e) =>
    [
      esc(e.job_number), esc(e.job_reg), esc(e.date), esc(e.time),
      esc(e.category), esc(e.label), String(e.amount), esc(e.currency),
      esc(e.notes), esc(e.driver_id), String(e.receipts.length),
    ].join(","),
  );

  const BOM = "\uFEFF";
  const csv = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([BOM + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "axentra-expenses.csv";
  a.click();
  URL.revokeObjectURL(url);
}
