import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, day, isGate, label, SEGMENT_RE, type CustomerList } from "@/lib/admin";
import { money } from "@/lib/money";

export const metadata: Metadata = { title: "Customers" };

async function Body({ searchParams }: PageProps<"/admin/customers">) {
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next="/admin/customers" />;
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const segment = typeof sp.segment === "string" && SEGMENT_RE.test(sp.segment) ? sp.segment : "";
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);
  const qs = (p: number) =>
    new URLSearchParams({ ...(q ? { q } : {}), ...(segment ? { segment } : {}), ...(p > 1 ? { page: String(p) } : {}) }).toString();
  const r = await adminApi<CustomerList>(gate, `/admin/customers?${qs(page)}`);
  if (isGate(r)) return <AdminGateView gate={r} next="/admin/customers" />;
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  const segName = new Map(r.segments.map((s) => [s.code, s.name]));
  return (
    <>
      <div className="admin-head"><h1>Customers</h1></div>
      <p className="admin-sub">
        Konnex holds the customer record. Here you can correct marketing consent, add notes, issue goodwill codes and push a customer to Salesforce and Klaviyo again.
        Profile details are changed by the customer in their account; cases are worked in Salesforce.
      </p>
      <form className="admin-filters" method="get" action="/admin/customers" role="search">
        <label>
          <span className="sr-only">Search</span>
          <input type="search" name="q" defaultValue={q} placeholder="Name, email or customer ID" />
        </label>
        <label>
          <span className="sr-only">Segment</span>
          <select name="segment" defaultValue={segment}>
            <option value="">Any segment</option>
            {r.segments.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
          </select>
        </label>
        <button className="btn" type="submit">Search</button>
        {(q || segment) && <Link href="/admin/customers">Clear</Link>}
      </form>
      <p className="admin-sub">{r.total.toLocaleString("en-GB")} customer{r.total === 1 ? "" : "s"}, highest spend first{pages > 1 && `, page ${r.page} of ${pages}`}</p>
      <div className="admin-card flush">
        <table className="admin-table">
          <thead>
            <tr><th>Customer</th><th>Segment</th><th className="num">Orders</th><th className="num">Spend</th><th>Last order</th><th>Email</th><th>SMS</th><th>Synced to</th></tr>
          </thead>
          <tbody>
            {r.customers.length === 0 && <tr><td colSpan={8}>No customers match.</td></tr>}
            {r.customers.map((c) => (
              <tr key={c.ref}>
                <td>
                  <Link href={`/admin/customers/${c.ref}`}>{c.name}</Link>
                  <div className="admin-sub">{c.email}</div>
                </td>
                <td>{c.segment ? segName.get(c.segment) ?? label(c.segment) : "–"}</td>
                <td className="num">{c.orders}</td>
                <td className="num">{money(c.spend)}</td>
                <td>{c.lastOrderAt ? day(c.lastOrderAt) : "–"}</td>
                <td><span className={`admin-status ${c.emailOk ? "s-on" : "s-off"}`}>{c.emailOk ? "Yes" : "No"}</span></td>
                <td><span className={`admin-status ${c.smsOk ? "s-on" : "s-off"}`}>{c.smsOk ? "Yes" : "No"}</span></td>
                <td>{[c.salesforce && "Salesforce", c.klaviyo && "Klaviyo"].filter(Boolean).join(", ") || "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav className="admin-pager" aria-label="Pages">
          {r.page > 1 ? <Link href={`/admin/customers?${qs(r.page - 1)}`}>Previous</Link> : <span />}
          {r.page < pages ? <Link href={`/admin/customers?${qs(r.page + 1)}`}>Next</Link> : <span />}
        </nav>
      )}
    </>
  );
}

export default function AdminCustomers(props: PageProps<"/admin/customers">) {
  return (
    <Suspense fallback={<p className="admin-sub">Loading customers…</p>}>
      <Body {...props} />
    </Suspense>
  );
}
