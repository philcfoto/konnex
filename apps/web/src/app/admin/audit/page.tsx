import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, isGate, when, type AuditRow } from "@/lib/admin";

export const metadata: Metadata = { title: "Audit log" };

const href = (a: AuditRow) =>
  a.entity === "order" ? `/admin/orders/${a.entityId}` : a.entity === "product" ? `/admin/products/${a.entityId}`
  : a.entity === "customer" ? `/admin/customers/${a.entityId}` : a.entity === "discount" || a.entity === "segment" ? "/admin/marketing"
  : a.entity === "integration_issue" ? "/admin/integrations?status=resolved" : a.entity === "integration" ? "/admin/integrations" : null;

async function Body() {
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next="/admin/audit" />;
  const r = await adminApi<{ entries: AuditRow[] }>(gate, "/admin/audit?limit=200");
  if (isGate(r)) return <AdminGateView gate={r} next="/admin/audit" />;
  return (
    <>
      <div className="admin-head"><h1>Audit log</h1></div>
      <p className="admin-sub">Every change made in the console, written in the same database transaction as the change. The console&apos;s database user can add rows but never edit or delete them.</p>
      <div className="admin-card flush">
        <table className="admin-table">
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Change</th></tr></thead>
          <tbody>
            {r.entries.length === 0 && <tr><td colSpan={5}>Nothing has been changed in the console yet.</td></tr>}
            {r.entries.map((a, i) => {
              const link = href(a);
              return (
                <tr key={i}>
                  <td>{when(a.at)}</td>
                  <td>{a.actor}</td>
                  <td className="mono">{a.action}</td>
                  <td>{link ? <Link href={link} className="mono">{a.entityId}</Link> : <span className="mono">{a.entity} {a.entityId}</span>}</td>
                  <td><code className="admin-diff">{JSON.stringify(a.before)} → {JSON.stringify(a.after)}</code></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function AdminAudit() {
  return (
    <Suspense fallback={<p className="admin-sub">Loading the audit log…</p>}>
      <Body />
    </Suspense>
  );
}
