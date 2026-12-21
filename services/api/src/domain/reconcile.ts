import { klaviyoServerEnabled, listKonnexProfiles, upsertProfile } from "../integrations/klaviyo";
import { listKonnexContacts, SALESFORCE_BATCH, salesforceEnabled, upsertContacts } from "../integrations/salesforce";
import type { DataPort } from "../platform/data-port";
import type { ExternalRefInput, ExternalSystem, IssueInput, ReconcileRow } from "./crm";

// Nightly reconcile (ADR 0010). Each system owns its own slice, so drift is
// expected now and then (a Contact deleted by hand, a failed sync that ran
// out of retries). This compares PostgreSQL with each vendor and logs what
// differs to integration_issue for the ops console; it repairs nothing on
// its own except re-linking ids, because a person should decide whether a
// missing record is a bug or a deliberate delete.

export type ReconcileSummary = Record<ExternalSystem, { checked: number; remote: number; issues: number; relinked: number } | "stub">;

type Remote = { id: string; customerRef: string; email: string | null };

/** Pure comparison, so it can be tested without a vendor. */
export function compare(system: ExternalSystem, local: ReconcileRow[], remote: Remote[]): { issues: IssueInput[]; relink: ExternalRefInput[] } {
  const issues: IssueInput[] = [];
  const relink: ExternalRefInput[] = [];
  const byRef = new Map(remote.map((r) => [r.customerRef, r]));
  const localRefs = new Set(local.map((l) => l.customerRef));
  for (const l of local) {
    const r = byRef.get(l.customerRef);
    const linked = l.externalIds[system];
    if (l.deleted) {
      if (r) issues.push({ system, entity: "customer", entityId: l.customerRef, problem: "missing_local", detail: { note: "erased in Konnex but still held remotely", remote_id: r.id } });
      continue;
    }
    if (!r) {
      if (linked || l.recent) {
        issues.push({ system, entity: "customer", entityId: l.customerRef, problem: "missing_remote", detail: { linked_id: linked ?? null } });
      }
      continue;
    }
    if (linked !== r.id) relink.push({ customerRef: l.customerRef, system, externalId: r.id });
    if (r.email && r.email.toLowerCase() !== l.email.toLowerCase()) {
      issues.push({ system, entity: "customer", entityId: l.customerRef, problem: "field_mismatch", detail: { field: "email", remote_id: r.id } });
    }
  }
  // Remote records whose customer_ref Konnex doesn't recognise at all. The
  // inventory only lists linked and recent customers, so a remote record for
  // an older unlinked customer is re-linked by the next sync, not flagged.
  for (const r of remote) {
    if (!localRefs.has(r.customerRef) && !/^[0-9a-f-]{36}$/i.test(r.customerRef)) {
      issues.push({ system, entity: "customer", entityId: r.customerRef, problem: "missing_local", detail: { remote_id: r.id, note: "not a Konnex customer_ref" } });
    }
  }
  return { issues, relink };
}

export async function runReconcile(data: DataPort): Promise<ReconcileSummary> {
  const local = await data.reconcileInventory();
  const summary = {} as ReconcileSummary;
  const sources: [ExternalSystem, () => boolean, () => Promise<Remote[]>][] = [
    ["salesforce", salesforceEnabled, listKonnexContacts],
    ["klaviyo", klaviyoServerEnabled, listKonnexProfiles],
  ];
  for (const [system, enabled, list] of sources) {
    if (!enabled()) {
      summary[system] = "stub";
      continue;
    }
    const remote = await list();
    const { issues, relink } = compare(system, local, remote);
    if (relink.length) await data.recordExternalRefs(relink);
    const logged = issues.length ? await data.recordIntegrationIssues(issues) : 0;
    summary[system] = { checked: local.length, remote: remote.length, issues: logged, relinked: relink.length };
  }
  console.log(JSON.stringify({ level: "INFO", msg: "reconcile finished", summary }));
  return summary;
}

/**
 * Loads customers a vendor doesn't have yet, most valuable first, capped
 * (Salesforce Developer Edition storage, Klaviyo free-plan profiles).
 * Salesforce goes 200 Contacts per call: the 2,500 seed customers would be
 * 13 API calls of the 15,000 a day the org allows.
 */
export async function runBackfill(data: DataPort, system: ExternalSystem, limit?: number): Promise<{ system: ExternalSystem; sent: number; failed: number } | { system: ExternalSystem; result: "stub" }> {
  const cap = limit ?? Number(system === "salesforce" ? process.env.SALESFORCE_BACKFILL_LIMIT ?? 1000 : process.env.KLAVIYO_BACKFILL_LIMIT ?? 200);
  if (system === "salesforce" ? !salesforceEnabled() : !klaviyoServerEnabled()) return { system, result: "stub" };
  const refs = await data.backfillCandidates(system, cap);
  let sent = 0, failed = 0;
  for (let i = 0; i < refs.length; i += SALESFORCE_BATCH) {
    const snaps = (await data.customerSnapshots(refs.slice(i, i + SALESFORCE_BATCH))).filter((s) => !s.deleted);
    const ok: ExternalRefInput[] = [];
    const bad: IssueInput[] = [];
    if (system === "salesforce") {
      for (const r of await upsertContacts(snaps)) {
        if (r.ok) ok.push({ customerRef: r.customerRef, system, externalId: r.id });
        else bad.push({ system, entity: "customer", entityId: r.customerRef, problem: "sync_failed", detail: { reason: "backfill", error: r.error } });
      }
    } else {
      // Klaviyo's profile-import is one profile per call (75/s burst).
      for (const s of snaps) {
        try {
          ok.push({ customerRef: s.customerRef, system, externalId: (await upsertProfile(s)).id });
        } catch (e) {
          bad.push({ system, entity: "customer", entityId: s.customerRef, problem: "sync_failed", detail: { reason: "backfill", error: String(e).slice(0, 300) } });
        }
      }
    }
    if (ok.length) await data.recordExternalRefs(ok);
    if (bad.length) await data.recordIntegrationIssues(bad);
    sent += ok.length;
    failed += bad.length;
  }
  console.log(JSON.stringify({ level: "INFO", msg: "backfill finished", system, sent, failed }));
  return { system, sent, failed };
}

/** A reconcile or backfill, nightly or asked for in the admin console. */
export type RunRequest =
  | { kind?: "reconcile"; trigger?: "schedule" | "admin"; requestedBy?: string | null }
  | { kind: "backfill"; system: ExternalSystem; limit?: number; trigger?: "schedule" | "admin"; requestedBy?: string | null };

/** Runs the job and records its outcome in integration_run, even when it fails. */
export async function runJob(data: DataPort, req: RunRequest) {
  const startedAt = new Date().toISOString();
  const base = { trigger: req.trigger ?? "schedule", requestedBy: req.requestedBy ?? null, startedAt } as const;
  const kind = req.kind === "backfill" ? "backfill" : "reconcile";
  const system = req.kind === "backfill" ? req.system : null;
  try {
    const result = req.kind === "backfill" ? await runBackfill(data, req.system, req.limit) : await runReconcile(data);
    await data.recordIntegrationRun({ ...base, kind, system, ok: true, result });
    return result;
  } catch (e) {
    await data.recordIntegrationRun({ ...base, kind, system, ok: false, result: { error: String(e).slice(0, 500) } }).catch(() => undefined);
    throw e;
  }
}
