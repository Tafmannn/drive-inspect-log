import { createStore, del, entries, get, set } from "idb-keyval";

type StoredReceipt = { id?: string; name: string; type: string; lastModified: number; bytes: ArrayBuffer };
export interface ExpenseDraft {
  jobId: string;
  category: string;
  funding?: import("./expenseApi").ExpenseFunding | "";
  amount: string;
  date: string;
  time: string;
  label: string;
  notes: string;
  supplier?: string;
  vatAmount?: string;
  requestId?: string;
  createdExpenseId?: string | null;
  receipts?: StoredReceipt[];
  /** When the draft was last written on this device (ms since epoch). */
  savedAt?: number;
}

const store = createStore("axentra-expense-drafts", "drafts");

export async function writeExpenseDraft(key: string, data: ExpenseDraft, files: { id: string; file: File }[]) {
  const receipts = await Promise.all(files.map(async ({ id, file }) => ({
    id, name: file.name, type: file.type, lastModified: file.lastModified, bytes: await file.arrayBuffer(),
  })));
  if (receipts.some(receipt => receipt.bytes.byteLength === 0)) throw new Error("A receipt could not be saved locally.");
  await set(key, { ...data, receipts, savedAt: Date.now() }, store);
}

export const readExpenseDraft = (key: string) => get<ExpenseDraft>(key, store);
export const deleteExpenseDraft = (key: string) => del(key, store);
export const restoreExpenseFiles = (data: ExpenseDraft) => (data.receipts ?? []).map(
  ({ id, bytes, name, type, lastModified }) => ({ id: id ?? crypto.randomUUID(), file: new File([bytes], name, { type, lastModified }) }),
);

export interface ListedExpenseDraft {
  key: string;
  /** Job the draft was opened from ("" for the global add-expense route). */
  routeJobId: string;
  draft: ExpenseDraft;
}

/** True when a draft holds anything the driver entered (autosave also writes empty forms). */
export function draftHasContent(d: ExpenseDraft): boolean {
  return Boolean(
    d.amount || d.category || d.label || d.notes || d.supplier || d.vatAmount ||
    d.createdExpenseId || (d.receipts?.length ?? 0) > 0,
  );
}

/**
 * Expense drafts kept on this device for one user, newest first. Keys are
 * `expense:<userId>:<jobId>` (see ExpenseForm); only drafts with content count.
 */
export async function listExpenseDrafts(userKey: string): Promise<ListedExpenseDraft[]> {
  const prefix = `expense:${userKey}:`;
  const all = await entries<string, ExpenseDraft>(store);
  return all
    .filter(([key, draft]) => typeof key === "string" && key.startsWith(prefix) && draft && draftHasContent(draft))
    .map(([key, draft]) => ({ key, routeJobId: key.slice(prefix.length), draft }))
    .sort((a, b) => (b.draft.savedAt ?? 0) - (a.draft.savedAt ?? 0));
}
