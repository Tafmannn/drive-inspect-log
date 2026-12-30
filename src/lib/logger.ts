// src/lib/logger.ts
// Lightweight client-side event logging to Supabase client_logs table.
// Best-effort only — never crashes the app.

import { supabase } from "@/integrations/supabase/client";
import { E2E_TEST_MODE } from "@/lib/runtimeMode";
import { APP_BUILD } from "@/lib/buildInfo";
import { getDeviceInfo } from "@/lib/deviceInfo";

export type LogSeverity = "info" | "warn" | "error";

export type LogSource = "ui" | "api" | "edge" | "db" | "storage" | "sheets" | "unknown";
export type LogType = "auth" | "rls" | "dvla" | "company" | "sheets" | "upload" | "jobs" | "users" | "routing" | "unknown";

interface LogOptions {
  jobId?: string;
  userId?: string;
  orgId?: string;
  message?: string;
  context?: Record<string, unknown>;
  source?: LogSource;
  type?: LogType;
}

/**
 * Log a client event. In E2E_TEST_MODE, also persists to client_logs.
 * Always logs to console in dev.
 */
export async function logClientEvent(
  event: string,
  severity: LogSeverity = "info",
  options: LogOptions = {},
): Promise<void> {
  try {
    const { jobId, message, context, source, type } = options;

    // Auto-resolve userId from session if not provided
    let userId = options.userId ?? null;
    let orgId = options.orgId ?? null;
    if (!userId || !orgId) {
      try {
        const { data } = await supabase.auth.getSession();
        if (data?.session?.user) {
          userId = userId ?? data.session.user.id;
          orgId = orgId ?? data.session.user.app_metadata?.org_id ?? data.session.user.user_metadata?.org_id ?? null;
        }
      } catch {
        // best-effort
      }
    }

    // Always log to console in dev or test mode
    if (import.meta.env.DEV || E2E_TEST_MODE) {
      const tag = `[${severity.toUpperCase()}] [${source ?? "unknown"}/${type ?? "unknown"}]`;
      const method = severity === "error" ? console.error : severity === "warn" ? console.warn : console.log;
      method(tag, event, message ?? "", context ?? "");
    }

    const device = await getDeviceInfo();

    // Always persist to client_logs (best-effort)
    // IMPORTANT: use null (not undefined) so org_id survives JSON serialisation
    await supabase.from("client_logs").insert({
      event,
      severity,
      job_id: jobId ?? null,
      user_id: userId ?? null,
      message: message ?? null,
      context: {
        ...((context as Record<string, unknown>) ?? {}),
        source: source ?? "unknown",
        type: type ?? "unknown",
        org_id: orgId ?? null,
        // Which build sent this, so errors from phones that have not taken
        // the latest update can be told apart.
        app_build: APP_BUILD.commit,
        app_built_at: APP_BUILD.builtAt,
        app_env: APP_BUILD.env,
        // Phone, system and browser, so a fault on one kind of phone shows up.
        device: device ? { ...device } : null,
      },
    });
  } catch {
    // best-effort only — never break the app for logging
  }
}

// Browsers dispatch these layout notifications without a thrown exception.
// Preserve the diagnostic, but don't count it as an application crash.
export function windowErrorSeverity(event: Pick<ErrorEvent, "message" | "error">): LogSeverity {
  if (event.error == null && (
    event.message === "ResizeObserver loop completed with undelivered notifications." ||
    event.message === "ResizeObserver loop limit exceeded"
  )) return "info";
  return "error";
}

/**
 * Capture unhandled promise rejections and errors globally
 */
export function installGlobalErrorHandlers(): void {
  if (typeof window === "undefined") return;
  void getDeviceInfo(); // ready before any error, so a crash and quick reload still gets logged

  window.addEventListener("unhandledrejection", (e) => {
    void logClientEvent("unhandled_promise_rejection", "error", {
      message: e.reason?.message ?? String(e.reason),
      source: "ui",
      type: "unknown",
      context: { stack: e.reason?.stack?.slice(0, 500) },
    });
  });

  window.addEventListener("error", (e) => {
    void logClientEvent("uncaught_error", windowErrorSeverity(e), {
      message: e.message,
      source: "ui",
      type: "unknown",
      context: { filename: e.filename, lineno: e.lineno, colno: e.colno },
    });
  });
}
