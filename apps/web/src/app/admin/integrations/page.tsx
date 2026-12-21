import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, isGate, label, PROBLEMS, systemName, when, type Integrations } from "@/lib/admin";
import { dismissIssue, relayOutbox, requestRun, retryIssue } from "./actions";

export const metadata: Metadata = { title: "Integrations" };

const n = (v: number) => v.toLocaleString("en-GB");

/** One line for a run's result: counts per system, "not set up" for stubs. */
function summary(r: Integrations["runs"][number]): string {
  const res = (r.result ?? {}) as Record<string, unknown>;
  if (!r.ok) return `Failed: ${String(res.error ?? "unknown error")}`;
  if (r.kind === "backfill") {
    if (res.result === "stub") return "Not set up yet (no API key)";
    return `${n(Number(res.sent ?? 0))} sent, ${n(Number(res.failed ?? 0))} failed`;
  }
  return ["salesforce", "klaviyo"]
    .map((s) => {
      const v = res[s] as { checked: number; remote: number; issues: number; relinked: number } | "stub" | undefined;
      if (!v) return null;
      if (v === "stub") return `${systemName(s)}: not set up`;
      return `${systemName(s)}: ${n(v.remote)} records, ${n(v.issues)} new issue${v.issues === 1 ? "" : "s"}, ${n(v.relinked)} relinked`;
    })
    .filter(Boolean)
    .join(" · ");
}

/** What the issue's detail says, in a few words. */
function detail(d: Record<string, unknown>): string {
  return [d.field && `field: ${d.field}`, d.note, d.reason && `during ${d.reason}`, d.error, d.remote_id && `remote id ${d.remote_id}`, d.linked_id && `was linked to ${d.linked_id}`]
    .filter(Boolean)
    .map(String)
    .join(" · ")
    .slice(0, 240);
}

async function Body({ searchParams }: PageProps<"/admin/integrations">) {
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next="/admin/integrations" />;
  const sp = await searchParams;
  const status = sp.status === "resolved" ? "resolved" : "open";
  const system = typeof sp.system === "string" && /^[a-z_]{2,20}$/.test(sp.system) ? sp.system : "";
  const problem = typeof sp.problem === "string" && sp.problem in PROBLEMS ? sp.problem : "";
  const qs = new URLSearchParams({ ...(status === "resolved" ? { status } : {}), ...(system ? { system } : {}), ...(problem ? { problem } : {}) }).toString();
  const r = await adminApi<Integrations>(gate, `/admin/integrations${qs ? `?${qs}` : ""}`);
  if (isGate(r)) return <AdminGateView gate={r} next="/admin/integrations" />;
  const error = typeof sp.error === "string" ? sp.error : null;
  const done = typeof sp.done === "string" ? sp.done : null;
  return (
    <>
      <div className="admin-head"><h1>Integrations</h1></div>
      <p className="admin-sub">
        Konnex sends customers to Salesforce and Klaviyo through the outbox. When a sync fails, or the nightly reconcile (02:30 UTC) finds the systems disagree, an
        issue appears here. Retry sends the customer through the sync again; dismiss closes an issue you have dealt with by hand.
      </p>
      {done && <p className="admin-flash ok" role="status">{done}</p>}
      {error && <p className="admin-flash err" role="alert">{error}</p>}

      <div className="admin-grid two">
        <section className="admin-card">
          <h2>Systems</h2>
          <table className="admin-table">
            <thead><tr><th>System</th><th className="num">Customers linked</th><th className="num">Open issues</th></tr></thead>
            <tbody>
              {r.systems.map((s) => (
                <tr key={s.system}>
                  <td>{systemName(s.system)}</td>
                  <td className="num">{s.system === "crm" ? "–" : `${n(s.linked)} of ${n(r.customers)}`}</td>
                  <td className="num">{s.open > 0 ? <Link href={`/admin/integrations?system=${s.system}`}>{n(s.open)}</Link> : 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Run now</h2>
          <form action={requestRun} className="admin-inline">
            <input type="hidden" name="what" value="reconcile" />
            <button type="submit" className="btn ghost small">Reconcile Salesforce and Klaviyo</button>
          </form>
          <form action={requestRun} className="admin-inline">
            <label>
              <span className="sr-only">Backfill to</span>
              <select name="what" defaultValue="backfill-salesforce">
                <option value="backfill-salesforce">Backfill to Salesforce</option>
                <option value="backfill-klaviyo">Backfill to Klaviyo</option>
              </select>
            </label>
            <label>up to
              <select name="limit" defaultValue="200">
                {[50, 200, 500, 1000].map((v) => <option key={v} value={v}>{v} customers</option>)}
              </select>
            </label>
            <button type="submit" className="btn ghost small">Start</button>
          </form>
          <p className="admin-sub">
            Reconcile compares the systems and logs what differs; it changes nothing except relinking IDs. Backfill sends customers the other system doesn&apos;t
            have yet, highest spend first. Salesforce Developer Edition holds about 5 MB, so keep backfills small.
          </p>
        </section>

        <section className="admin-card">
          <h2>Recent runs</h2>
          <table className="admin-table">
            <tbody>
              {r.runs.length === 0 && <tr><td>No runs recorded yet. The nightly reconcile and any run you start here appear in this list.</td></tr>}
              {r.runs.map((x, i) => (
                <tr key={i}>
                  <td>{when(x.finishedAt)}<div className="admin-sub">{x.trigger === "admin" ? x.requestedBy ?? "Admin" : "Nightly"}</div></td>
                  <td>
                    {label(x.kind)}{x.system && ` to ${systemName(x.system)}`}
                    <div className={x.ok ? "admin-sub" : "admin-sub err"}>{summary(x)}</div>
                  </td>
                  <td><span className={`admin-status ${x.ok ? "s-on" : "s-off"}`}>{x.ok ? "Done" : "Failed"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="admin-card">
        <h2>Issues</h2>
        <form className="admin-filters" method="get" action="/admin/integrations">
          <label>
            <span className="sr-only">Status</span>
            <select name="status" defaultValue={status}>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
          <label>
            <span className="sr-only">System</span>
            <select name="system" defaultValue={system}>
              <option value="">Any system</option>
              {r.systems.map((s) => <option key={s.system} value={s.system}>{systemName(s.system)}</option>)}
            </select>
          </label>
          <label>
            <span className="sr-only">Problem</span>
            <select name="problem" defaultValue={problem}>
              <option value="">Any problem</option>
              {Object.entries(PROBLEMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <button className="btn" type="submit">Show</button>
          {qs && <Link href="/admin/integrations">Clear</Link>}
        </form>
        <p className="admin-sub">
          {n(r.total)} {status} issue{r.total === 1 ? "" : "s"}{r.total > r.issues.length && `, newest ${r.issues.length} shown`}
          {status === "open" && r.byProblem.length > 0 && ` · ${r.byProblem.map((b) => `${systemName(b.system)} ${PROBLEMS[b.problem]?.toLowerCase() ?? b.problem}: ${b.open}`).join(", ")}`}
        </p>
        <table className="admin-table issues">
          <thead><tr><th>Found</th><th>System</th><th>Problem</th><th>Record</th><th>{status === "open" ? "Action" : "Resolved"}</th></tr></thead>
          <tbody>
            {r.issues.length === 0 && <tr><td colSpan={5}>{status === "open" ? "No open issues. Everything is in step." : "No resolved issues."}</td></tr>}
            {r.issues.map((i) => {
              const canRetry = i.customer && i.problem !== "missing_local";
              return (
                <tr key={i.id}>
                  <td>{when(i.foundAt)}<div className="admin-sub">#{i.id}</div></td>
                  <td>{systemName(i.system)}</td>
                  <td>{PROBLEMS[i.problem] ?? label(i.problem)}<div className="admin-sub">{detail(i.detail)}</div></td>
                  <td>
                    {i.customer ? <Link href={`/admin/customers/${i.customer.ref}`}>{i.customer.name}</Link> : <span className="mono">{i.entityId}</span>}
                    {i.entity === "order" && <div className="admin-sub"><Link href={`/admin/orders/${i.entityId}`} className="mono">{i.entityId}</Link></div>}
                  </td>
                  <td>
                    {i.resolvedAt ? when(i.resolvedAt) : (
                      <div className="admin-actions">
                        {canRetry && (
                          <form action={retryIssue}>
                            <input type="hidden" name="id" value={i.id} />
                            <input type="hidden" name="system" value={system} />
                            <input type="hidden" name="problem" value={problem} />
                            <button type="submit" className="btn ghost small">Retry</button>
                          </form>
                        )}
                        <form action={dismissIssue} className="admin-inline">
                          <input type="hidden" name="id" value={i.id} />
                          <input type="hidden" name="system" value={system} />
                          <input type="hidden" name="problem" value={problem} />
                          <label><span className="sr-only">How it was handled</span><input name="note" placeholder="How you handled it" required minLength={3} maxLength={500} size={18} /></label>
                          <button type="submit" className="btn ghost small">Dismiss</button>
                        </form>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="admin-card" id="outbox">
        <h2>Outbox</h2>
        <p className="admin-sub">
          Every change is written to the outbox in the same transaction, then relayed to the event table straight away; a schedule picks up anything missed every 5
          minutes. {r.outbox.pending === 0 ? "Nothing is waiting." : `${n(r.outbox.pending)} waiting, oldest ${r.outbox.oldestMinutes ?? 0} min (${r.outbox.byType.map((t) => `${t.type} ${t.pending}`).join(", ")}).`}
        </p>
        <form action={relayOutbox}>
          <button type="submit" className="btn ghost small" disabled={r.outbox.pending === 0}>Relay waiting events now</button>
        </form>
        <h2>Latest events</h2>
        <table className="admin-table">
          <tbody>
            {r.outbox.recent.map((e, i) => (
              <tr key={i}>
                <td>{when(e.at)}</td>
                <td className="mono">{e.type}</td>
                <td className="mono">{e.aggregate}</td>
                <td>{e.relayedAt ? <span className="admin-status s-on">Relayed</span> : <span className="admin-status s-off">Waiting</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

export default function AdminIntegrations(props: PageProps<"/admin/integrations">) {
  return (
    <Suspense fallback={<p className="admin-sub">Loading integrations…</p>}>
      <Body {...props} />
    </Suspense>
  );
}
