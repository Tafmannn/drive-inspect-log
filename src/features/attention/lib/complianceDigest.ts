/**
 * Compliance Digest – Group compliance exceptions by affected entity (driver / client / organisation).
 * Pure transformation, no fetching.
 */

import type { AttentionException } from "../types/exceptionTypes";

export type DigestEntityType = "driver" | "client" | "organisation" | "job" | "other";

export interface DigestGroup {
  id: string;
  entityType: DigestEntityType;
  entityId: string;
  entityName: string;
  route: string;
  expiredCount: number;
  expiringCount: number;
  missingCount: number;
  /** Alerts that aren't a date or a gap, such as a vehicle collected during an MOT hold. */
  checkCount: number;
  highestSeverity: "critical" | "high" | "medium" | "low";
  items: AttentionException[];
}

export interface ComplianceSubject {
  about: DigestEntityType;
  /** The client's own id for a client, so its name can be looked up. */
  key: string;
  name: string;
}

/** Who or what an alert is about. The phone and desktop pages both sort alerts with this. */
export function complianceSubject(e: AttentionException): ComplianceSubject {
  const route = e.actionRoute || "";
  const id = /^\/admin\/drivers\/([^/?#]+)/.exec(route)?.[1];
  const name = e.detail.split(" — ")[0].trim();
  if (id) return { about: "driver", key: `driver:${id}`, name: name || "A driver" };
  // A driver with no account to open: the alert links to the drivers list instead.
  if (route === "/control/drivers") return { about: "driver", key: `driver:${name || e.id}`, name: name || "A driver" };
  const client = /^\/control\/clients\/([^/?#]+)/.exec(route)?.[1];
  if (client) return { about: "client", key: client, name: "A customer" };
  const org = /^\/super-admin\/orgs\/([^/?#]+)/.exec(route)?.[1];
  if (org) return { about: "organisation", key: `org:${org}`, name: e.orgName ?? "Your organisation" };
  if (e.jobId) return { about: "job", key: `job:${e.jobId}`, name: /^(.+?)(?::| was )/.exec(e.detail)?.[1] ?? e.jobNumber ?? "A job" };
  return { about: "other", key: e.id, name: name || e.title };
}

const SEV_RANK: Record<DigestGroup["highestSeverity"], number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export function complianceKind(exc: AttentionException): "expired" | "expiring" | "missing" | "check" {
  const t = exc.title.toLowerCase();
  // First, because "Missing licence expiry" also mentions expiry.
  if (/(?:^missing)|(?:not captured)/.test(t)) return "missing";
  if (t.includes("expired")) return "expired";
  if (t.includes("expir") || t.includes("ending soon")) return "expiring";
  return "check";
}

export function groupComplianceDigest(
  exceptions: AttentionException[],
  clients: ReadonlyMap<string, string> = new Map(),
): DigestGroup[] {
  const map = new Map<string, DigestGroup>();

  for (const exc of exceptions) {
    if (exc.category !== "compliance") continue;
    const entity = complianceSubject(exc);
    const key = `${entity.about}:${entity.key}`;
    let group = map.get(key);
    if (!group) {
      group = {
        id: key,
        entityType: entity.about,
        entityId: entity.key,
        entityName: (entity.about === "client" && clients.get(entity.key)) || entity.name,
        route: exc.actionRoute || "",
        expiredCount: 0,
        expiringCount: 0,
        missingCount: 0,
        checkCount: 0,
        highestSeverity: exc.severity,
        items: [],
      };
      map.set(key, group);
    }
    group.items.push(exc);
    const cls = complianceKind(exc);
    if (cls === "expired") group.expiredCount += 1;
    else if (cls === "expiring") group.expiringCount += 1;
    else if (cls === "missing") group.missingCount += 1;
    else group.checkCount += 1;

    if (SEV_RANK[exc.severity] > SEV_RANK[group.highestSeverity]) {
      group.highestSeverity = exc.severity;
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const sev = SEV_RANK[b.highestSeverity] - SEV_RANK[a.highestSeverity];
    if (sev !== 0) return sev;
    return b.items.length - a.items.length;
  });
}
