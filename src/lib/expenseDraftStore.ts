import { createStore, del, get, set } from "idb-keyval";

type StoredReceipt = { id?: string; name: string; type: string; lastModified: number; bytes: ArrayBuffer };
export interface ExpenseDraft {
  jobId: string;
  category: string;
  amount: string;
  date: string;
  time: string;
  label: string;
  notes: string;
  supplier?: string;
  vatAmount?: string;
  createdExpenseId?: string | null;
  receipts?: StoredReceipt[];
}

const store = createStore("axentra-expense-drafts", "drafts");

export async function writeExpenseDraft(key: string, data: ExpenseDraft, files: { id: string; file: File }[]) {
  const receipts = await Promise.all(files.map(async ({ id, file }) => ({
    id, name: file.name, type: file.type, lastModified: file.lastModified, bytes: await file.arrayBuffer(),
  })));
  if (receipts.some(receipt => receipt.bytes.byteLength === 0)) throw new Error("A receipt could not be saved locally.");
  await set(key, { ...data, receipts }, store);
}

export const readExpenseDraft = (key: string) => get<ExpenseDraft>(key, store);
export const deleteExpenseDraft = (key: string) => del(key, store);
export const restoreExpenseFiles = (data: ExpenseDraft) => (data.receipts ?? []).map(
  ({ id, bytes, name, type, lastModified }) => ({ id: id ?? crypto.randomUUID(), file: new File([bytes], name, { type, lastModified }) }),
);
