import { query, tx } from "../platform/db";
import { ApiError } from "../platform/errors";
import { relayOutbox, relaySoon } from "../platform/outbox";
import { audit, type Actor } from "./admin";
import { emitCustomerChanged } from "./crm";

// Admin console step 4: integrations (ADR 0011), grants in
// 0016_admin_integrations.sql. Shows the integration_issue queue, the
// outbox and recent reconcile runs. Ops can retry an issue (the customer
// goes through the normal sync again, which resolves the issue when it
// works), dismiss an issue they have handled, ask for a reconcile or
// backfill, and relay stuck outbox rows. The console never calls a vendor
// itself: the admin function is in the VPC with no route out (ADR 0009).

export type IssueRow = {
  id: number; system: string; entity: string; entityId: string; problem: string; detail: Record<string, unknown>;
  foundAt: string; resolvedAt: string | null; customer: { ref: string; name: string } | null;
};

export type Integrations = {
  systems: { system: string; linked: number; open: number }[];
  customers: number;
  byProblem: { system: string; problem: string; open: number }[];
  issues: IssueRow[];
  total: number;
  outbox: { pending: number; oldestMinutes: number | null; byType: { type: string; pending: number }[]; recent: { type: string; aggregate: string; at: string; relayedAt: string | null }[] };
  runs: { kind: string; system: string | null; trigger: string; requestedBy: string | null; startedAt: string; finishedAt: string; ok: boolean; result: unknown }[];
};

const PROBLEMS = ["missing_remote", "missing_local", "field_mismatch", "sync_failed"] as const;

export async function getIntegrations(opts: { status?: "open" | "resolved"; system?: string; problem?: string } = {}): Promise<Integrations> {
  const where = [opts.status === "resolved" ? "i.resolved_at IS NOT NULL" : "i.resolved_at IS NULL"];
  const params: unknown[] = [];
  if (opts.system) {
    params.push(opts.system);
    where.push(`i.system = $${params.length}`);
  }
  if (opts.problem && (PROBLEMS as readonly string[]).includes(opts.problem)) {
    params.push(opts.problem);
    where.push(`i.problem = $${params.length}`);
  }
  const [issues, systems, [cust], byProblem, [ob], byType, recent, runs] = await Promise.all([
    query<{ id: string; system: string; entity: string; entity_id: string; problem: string; detail: Record<string, unknown> | null; found_at: Date; resolved_at: Date | null; customer_ref: string | null; name: string | null; full_count: string }>(
      `SELECT i.id, i.system, i.entity, i.entity_id, i.problem, i.detail, i.found_at, i.resolved_at,
              cu.customer_ref::text, cu.first_name || ' ' || cu.last_name AS name, count(*) OVER () AS full_count
         FROM integration_issue i
         LEFT JOIN orders o ON i.entity = 'order' AND o.order_number = i.entity_id
         LEFT JOIN customer cu ON cu.customer_ref::text = CASE WHEN i.entity = 'customer' THEN i.entity_id END OR cu.id = o.customer_id
        WHERE ${where.join(" AND ")}
        ORDER BY ${opts.status === "resolved" ? "i.resolved_at" : "i.found_at"} DESC, i.id DESC
        LIMIT 100`,
      params,
    ),
    query<{ system: string; linked: string; open: string }>(
      `SELECT s.system,
              (SELECT count(*) FROM external_ref x WHERE x.system = s.system) AS linked,
              (SELECT count(*) FROM integration_issue i WHERE i.system = s.system AND i.resolved_at IS NULL) AS open
         FROM (SELECT unnest(ARRAY['salesforce', 'klaviyo']) AS system
               UNION SELECT DISTINCT system FROM integration_issue WHERE resolved_at IS NULL) s
        ORDER BY 1 DESC`,
    ),
    query<{ n: string }>(`SELECT count(*) AS n FROM customer WHERE deleted_at IS NULL`),
    query<{ system: string; problem: string; open: string }>(
      `SELECT system, problem, count(*) AS open FROM integration_issue WHERE resolved_at IS NULL GROUP BY 1, 2 ORDER BY 1, 2`,
    ),
    query<{ pending: string; oldest_minutes: number | null }>(
      `SELECT count(*) AS pending, floor(extract(epoch FROM now() - min(created_at)) / 60)::int AS oldest_minutes FROM event_outbox WHERE relayed_at IS NULL`,
    ),
    query<{ event_type: string; pending: string }>(
      `SELECT event_type, count(*) AS pending FROM event_outbox WHERE relayed_at IS NULL GROUP BY 1 ORDER BY 2 DESC`,
    ),
    query<{ event_type: string; aggregate_type: string; aggregate_id: string; created_at: Date; relayed_at: Date | null }>(
      `SELECT event_type, aggregate_type, aggregate_id, created_at, relayed_at FROM event_outbox ORDER BY id DESC LIMIT 15`,
    ),
    query<{ kind: string; system: string | null; trigger: string; requested_by: string | null; started_at: Date; finished_at: Date; ok: boolean; result: unknown }>(
      `SELECT kind, system, trigger, requested_by, started_at, finished_at, ok, result FROM integration_run ORDER BY finished_at DESC LIMIT 10`,
    ),
  ]);
  return {
    systems: systems.map((s) => ({ system: s.system, linked: Number(s.linked), open: Number(s.open) })),
    customers: Number(cust.n),
    byProblem: byProblem.map((b) => ({ system: b.system, problem: b.problem, open: Number(b.open) })),
    issues: issues.map((i) => ({
      id: Number(i.id), system: i.system, entity: i.entity, entityId: i.entity_id, problem: i.problem, detail: i.detail ?? {},
      foundAt: i.found_at.toISOString(), resolvedAt: i.resolved_at?.toISOString() ?? null,
      customer: i.customer_ref ? { ref: i.customer_ref, name: i.name ?? "" } : null,
    })),
    total: issues.length ? Number(issues[0].full_count) : 0,
    outbox: {
      pending: Number(ob.pending),
      oldestMinutes: ob.oldest_minutes,
      byType: byType.map((t) => ({ type: t.event_type, pending: Number(t.pending) })),
      recent: recent.map((r) => ({ type: r.event_type, aggregate: `${r.aggregate_type} ${r.aggregate_id}`, at: r.created_at.toISOString(), relayedAt: r.relayed_at?.toISOString() ?? null })),
    },
    runs: runs.map((r) => ({
      kind: r.kind, system: r.system, trigger: r.trigger, requestedBy: r.requested_by, startedAt: r.started_at.toISOString(),
      finishedAt: r.finished_at.toISOString(), ok: r.ok, result: r.result,
    })),
  };
}

async function openIssue(c: Parameters<Parameters<typeof tx>[0]>[0], id: number) {
  const r = await c.query<{ id: string; system: string; entity: string; entity_id: string; problem: string; customer_id: string | null; resolved_at: Date | null }>(
    `SELECT i.id, i.system, i.entity, i.entity_id, i.problem, i.resolved_at,
            COALESCE(cu.id, o.customer_id)::text AS customer_id
       FROM integration_issue i
       LEFT JOIN customer cu ON i.entity = 'customer' AND cu.customer_ref::text = i.entity_id AND cu.deleted_at IS NULL
       LEFT JOIN orders o ON i.entity = 'order' AND o.order_number = i.entity_id
      WHERE i.id = $1`,
    [id],
  );
  const i = r.rows[0];
  if (!i) throw new ApiError(404, "Issue not found");
  if (i.resolved_at) throw new ApiError(409, "That issue is already resolved");
  return i;
}

/**
 * Sends the issue's customer through the normal Salesforce and Klaviyo sync
 * again. The sync resolves the issue when it succeeds, and logs a fresh one
 * if it fails, so nothing is marked fixed here.
 */
export async function retryIssue(actor: Actor, id: number): Promise<void> {
  await tx(async (c) => {
    const i = await openIssue(c, id);
    if (!i.customer_id) throw new ApiError(409, "Only customer and order issues can be retried. Check the record and dismiss the issue instead.");
    if (i.problem === "missing_local") throw new ApiError(409, "Konnex doesn't hold this record, so there is nothing to send. Remove it in the other system, then dismiss the issue.");
    await emitCustomerChanged(c, i.customer_id, "admin_retry", "konnex", { issue_id: Number(i.id) });
    await audit(c, actor, "integration.retry", "integration_issue", String(i.id), null, { system: i.system, entity: i.entity, entityId: i.entity_id, problem: i.problem });
  });
  await relaySoon();
}

/** Marks an issue as dealt with by a person, with a short note in the audit log. */
export async function dismissIssue(actor: Actor, id: number, note: string): Promise<void> {
  await tx(async (c) => {
    const i = await openIssue(c, id);
    await c.query(`UPDATE integration_issue SET resolved_at = now() WHERE id = $1`, [id]);
    await audit(c, actor, "integration.dismiss", "integration_issue", String(i.id), { resolved: false }, { resolved: true, note, system: i.system, problem: i.problem });
  });
}

/** Asks for a reconcile or a backfill. Notify passes it to the Reconcile function. */
export async function requestRun(actor: Actor, req: { kind: "reconcile" } | { kind: "backfill"; system: "salesforce" | "klaviyo"; limit: number }): Promise<void> {
  await tx(async (c) => {
    const [recent] = (
      await c.query<{ n: string }>(
        `SELECT count(*) AS n FROM admin_audit WHERE action = 'integration.run' AND at > now() - interval '10 minutes'`,
      )
    ).rows;
    if (Number(recent.n) >= 3) throw new ApiError(429, "Three runs were asked for in the last 10 minutes. Wait for them to finish.");
    const payload = { ...req, requestedBy: actor.email ?? actor.sub };
    await c.query(
      `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload) VALUES ('integration', $1, 'integration.run_requested', $2::jsonb)`,
      [req.kind === "backfill" ? `backfill-${req.system}` : "reconcile", JSON.stringify(payload)],
    );
    await audit(c, actor, "integration.run", "integration", req.kind, null, req);
  });
  await relaySoon();
}

/** Relays outbox rows the inline relay and the 5-minute schedule have not sent yet. */
export async function relayNow(actor: Actor): Promise<{ relayed: number }> {
  let relayed = 0;
  for (let i = 0; i < 5; i++) {
    const n = await relayOutbox(100);
    relayed += n;
    if (n < 100) break;
  }
  await tx((c) => audit(c, actor, "outbox.relay", "integration", "outbox", null, { relayed }));
  return { relayed };
}
