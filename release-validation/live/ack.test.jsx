// Run separately from unit tests. Only synthetic staging accounts and data.
import { it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createClient } from "@supabase/supabase-js";
import { useAdminMissingEvidence } from "@/hooks/useAdminDashboardData";
import { useEvidenceAckRealtime } from "@/hooks/useEvidenceAckRealtime";
import { acknowledgeMissingEvidence } from "@/lib/evidenceAckApi";

const holder = vi.hoisted(() => ({ client: null }));
vi.mock("@/integrations/supabase/client", () => ({
  get supabase() { return holder.client; },
}));

const url = "https://mfedxybzajdgavzmajkl.supabase.co";
const job = "5f000000-0000-4000-8000-0000000d0e01";
const admin = "5f000000-0000-4000-8000-0000000000a1";
const table = "attention_acknowledgements";

it("updates the live admin count on dismissal and undo without a reload", async () => {
  const password = process.env.STAGING_ADMIN_PASSWORD;
  if (process.env.STAGING_VERIFY_ACK !== "1" || process.env.STAGING_SUPABASE_URL?.replace(/\/+$/, "") !== url || !password || !process.env.STAGING_ANON_KEY) {
    throw new Error("Requires the designated staging admin fixture");
  }
  const client = createClient(url, process.env.STAGING_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => {
      if (new URL(input).origin !== url) throw new Error("Non-staging request");
      return fetch(input, { ...init, redirect: "error", signal: AbortSignal.timeout(15000) });
    } },
  });
  holder.client = client;
  const auth = await client.auth.signInWithPassword({ email: "zz-a-admin@axentra-staging.test", password });
  if (auth.error || auth.data.user?.id !== admin) throw new Error("Expected staging admin sign-in failed");
  const marker = "staging-validation-" + crypto.randomUUID();
  const scope = query => query.eq("job_id", job).eq("exception_id", "evidence:" + job);
  const remove = async () => {
    const result = await scope(client.from(table).delete()).eq("note", marker).eq("acknowledged_by", admin);
    if (result.error) throw new Error("Could not undo fixture acknowledgement");
    const verify = await scope(client.from(table).select("id")).eq("note", marker);
    expect(verify.data).toEqual([]);
  };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  let hook;
  let cleanup = false;
  // Observe the actual messages passed to the production callback, so a
  // reconnect or fallback poll alone cannot make this test pass.
  const events = [];
  const channel = client.channel.bind(client);
  const observe = vi.spyOn(client, "channel").mockImplementation((...args) => {
    const subscription = channel(...args);
    const on = subscription.on.bind(subscription);
    subscription.on = (type, filter, callback) => on(type, filter, payload => {
      if (type === "postgres_changes" && filter.table === table) events.push(payload);
      callback(payload);
    });
    return subscription;
  });
  try {
    const baseline = await scope(client.from(table).select("id"));
    expect(baseline.data).toEqual([]);
    const fixture = await client.from("jobs").select("external_job_number").eq("id", job).single();
    expect(fixture.data?.external_job_number).toBe("SAMPLE-1");
    hook = renderHook(() => {
      useEvidenceAckRealtime();
      return useAdminMissingEvidence();
    }, { wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider> });
    await waitFor(() => {
      expect(client.getChannels().some(channel => channel.state === "joined")).toBe(true);
      expect(hook.result.current.isSuccess && !hook.result.current.isFetching).toBe(true);
    }, { timeout: 30000 });
    const initial = hook.result.current.data;
    expect(initial).toBeGreaterThan(0);
    cleanup = true;
    await acknowledgeMissingEvidence(job, marker);
    await waitFor(() => {
      expect(events.some(e => e.eventType === "INSERT" && e.new.note === marker)).toBe(true);
      expect(hook.result.current.data).toBe(initial - 1);
    }, { timeout: 22000 });
    const inserted = events.find(e => e.eventType === "INSERT" && e.new.note === marker);
    await remove();
    cleanup = false;
    await waitFor(() => {
      expect(events.some(e => e.eventType === "DELETE" && e.old.id === inserted.new.id)).toBe(true);
      expect(hook.result.current.data).toBe(initial);
    }, { timeout: 22000 });
  } finally {
    hook?.unmount();
    qc.clear();
    observe.mockRestore();
    try {
      if (cleanup) await remove();
    } finally {
      await client.auth.signOut({ scope: "local" });
    }
  }
});
