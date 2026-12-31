#!/usr/bin/env node
// Creates the three synthetic sign-ins for the LOCAL stack. Called by
// scripts/dev/local-stack.sh; safe to run again. Refuses any non-loopback URL.
import { fileURLToPath } from "node:url";

export const LOCAL_USERS = ["driver@axentra.test", "admin@axentra.test", "owner@axentra.test"];
const PASSWORD = "axentra-local-only"; // local, synthetic accounts only

export function assertLoopback(raw) {
  let host = "";
  try {
    host = new URL(raw).hostname;
  } catch {
    /* falls through to the refusal */
  }
  if (!["127.0.0.1", "localhost"].includes(host)) {
    throw new Error(`REFUSED: test users are only created on this computer (got ${host || "no URL"})`);
  }
  return raw;
}

async function main() {
  const api = assertLoopback(process.env.API_URL);
  const key = process.env.SERVICE_ROLE_KEY;
  if (!key) throw new Error("The local stack did not report its service key. Is it running?");
  for (const email of LOCAL_USERS) {
    const res = await fetch(`${api}/auth/v1/admin/users`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }),
    });
    if (res.ok) continue;
    const body = await res.json().catch(() => ({}));
    if (body.error_code !== "email_exists") throw new Error(`Could not create ${email}: HTTP ${res.status} ${body.msg ?? ""}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
