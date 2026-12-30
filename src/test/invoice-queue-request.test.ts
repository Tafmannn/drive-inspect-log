import { expect, it } from "vitest";
import { readQueueRequest } from "../../supabase/functions/_shared/invoiceEmailQueue.ts";

const request = (raw: string) => ({ json: async () => JSON.parse(raw) });

it.each(["", "{", "null", "[]", "false", "42", '"drain"'])("rejects invalid queue input %j", async raw => {
  expect(await readQueueRequest(request(raw))).toBeNull();
});

it.each(["health", "drain", "list", "enqueue", "cancel"])("preserves %s request fields", async action => {
  const body = { action, orgId: "test", cc: ["user@example.test"] };
  expect(await readQueueRequest(request(JSON.stringify(body)))).toEqual(body);
});
