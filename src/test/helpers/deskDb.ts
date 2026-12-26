/** A small stand-in for the database, for the desktop page tests. Rows in, writes recorded, and any table can be made to fail. */
import { vi } from "vitest";

type Row = Record<string, unknown>;
export const db = {
  tables: {} as Record<string, Row[]>,
  fail: new Set<string>(),
  writes: [] as { table: string; op: string; row: unknown; where: Record<string, unknown> }[],
  rpc: vi.fn(async (_name: string, _args?: unknown): Promise<{ data: unknown; error: unknown }> => ({ data: null, error: null })),
  invoke: vi.fn(async (_name: string, _opts?: unknown): Promise<{ data: unknown; error: unknown }> => ({ data: {}, error: null })),
  reset() { this.tables = {}; this.fail.clear(); this.writes = []; this.rpc.mockReset().mockResolvedValue({ data: null, error: null }); this.invoke.mockReset().mockResolvedValue({ data: {}, error: null }); },
};

function query(table: string) {
  const tests: ((r: Row) => boolean)[] = [];
  const where: Record<string, unknown> = {};
  let one: "" | "maybe" | "must" = "";
  let write: { op: string; row: unknown } | null = null;
  let head = false;
  const run = () => {
    if (db.fail.has(table)) return { data: null, error: { message: "offline" }, count: null };
    if (write) {
      db.writes.push({ table, ...write, where });
      const rows = (Array.isArray(write.row) ? write.row : [write.row]).map((r, i) => ({ id: `new${i}`, ...where, ...(r as Row) }));
      return { data: one ? rows[0] : rows, error: null, count: rows.length };
    }
    const rows = structuredClone((db.tables[table] ?? []).filter((r) => tests.every((t) => t(r))));
    if (one) return rows[0] || one === "maybe" ? { data: rows[0] ?? null, error: null, count: rows.length } : { data: null, error: { message: "none", code: "PGRST116" }, count: 0 };
    return { data: head ? null : rows, error: null, count: rows.length };
  };
  const chain: Row = { then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no) };
  // A joined column ("jobs.status") is left to the page; only plain columns are filtered here.
  const filter = (name: string, test: (v: unknown, want: unknown) => boolean) => { chain[name] = (key: string, want: unknown) => { if (name === "eq") where[key] = want; tests.push((r) => key.includes(".") || !(key in r) || test(r[key], want)); return chain; }; };
  filter("eq", (v, w) => v === w); filter("neq", (v, w) => v !== w); filter("is", (v, w) => (v ?? null) === w); filter("in", (v, w) => (w as unknown[]).includes(v));
  filter("gte", (v, w) => v != null && String(v) >= String(w)); filter("lte", (v, w) => v != null && String(v) <= String(w)); filter("lt", (v, w) => v != null && String(v) < String(w)); filter("gt", (v, w) => v != null && String(v) > String(w));
  for (const op of ["order", "limit", "range", "or", "not", "ilike", "overrideTypes", "returns", "abortSignal", "contains"]) chain[op] = () => chain;
  chain.select = (_c?: string, o?: { head?: boolean }) => { head ||= !!o?.head; return chain; };
  chain.single = () => { one = "must"; return chain; };
  chain.maybeSingle = () => { one = "maybe"; return chain; };
  for (const op of ["insert", "update", "upsert", "delete"]) chain[op] = (row: unknown) => { write = { op, row }; return chain; };
  return chain;
}

const channel = { on: () => channel, subscribe: () => channel, unsubscribe: () => undefined };
export const supabase = {
  from: query, rpc: (name: string, args?: unknown) => db.rpc(name, args), functions: { invoke: (name: string, o?: unknown) => db.invoke(name, o) },
  auth: { getSession: async () => ({ data: { session: { access_token: "t", user: { id: "me" } } }, error: null }), getUser: async () => ({ data: { user: { id: "me", email: "a@example.com" } }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
  storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://files/one" }, error: null }), getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
  channel: () => channel, removeChannel: () => undefined,
};
