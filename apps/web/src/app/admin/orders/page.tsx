import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, isGate, label, ORDER_STATUSES, when, type OrderList } from "@/lib/admin";
import { money } from "@/lib/money";

export const metadata: Metadata = { title: "Orders" };

async function Body({ searchParams }: PageProps<"/admin/orders">) {
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next="/admin/orders" />;
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const status = typeof sp.status === "string" && (ORDER_STATUSES as readonly string[]).includes(sp.status) ? sp.status : "";
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);
  const qs = (p: number) => new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(p > 1 ? { page: String(p) } : {}) }).toString();
  const r = await adminApi<OrderList>(gate, `/admin/orders?${qs(page)}`);
  if (isGate(r)) return <AdminGateView gate={r} next="/admin/orders" />;
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  return (
    <>
      <div className="admin-head"><h1>Orders</h1></div>
      <form className="admin-filters" method="get" action="/admin/orders" role="search">
        <label>
          <span className="sr-only">Search</span>
          <input type="search" name="q" defaultValue={q} placeholder="Order number, email or name" />
        </label>
        <label>
          <span className="sr-only">Status</span>
          <select name="status" defaultValue={status}>
            <option value="">Any status</option>
            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </select>
        </label>
        <button className="btn" type="submit">Search</button>
        {(q || status) && <Link href="/admin/orders">Clear</Link>}
      </form>
      <p className="admin-sub">{r.total.toLocaleString("en-GB")} order{r.total === 1 ? "" : "s"}{pages > 1 && `, page ${r.page} of ${pages}`}</p>
      <div className="admin-card flush">
        <table className="admin-table">
          <thead>
            <tr><th>Order</th><th>Placed</th><th>Customer</th><th>Channel</th><th>Status</th><th className="num">Items</th><th className="num">Total</th></tr>
          </thead>
          <tbody>
            {r.orders.length === 0 && <tr><td colSpan={7}>No orders match.</td></tr>}
            {r.orders.map((o) => (
              <tr key={o.orderNumber}>
                <td><Link href={`/admin/orders/${o.orderNumber}`} className="mono">{o.orderNumber}</Link></td>
                <td>{when(o.placedAt)}</td>
                <td>{o.customer}<div className="admin-sub">{o.email}</div></td>
                <td>{o.channel}</td>
                <td><span className={`admin-status s-${o.status}`}>{label(o.status)}</span></td>
                <td className="num">{o.items}</td>
                <td className="num">{money(o.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav className="admin-pager" aria-label="Pages">
          {r.page > 1 ? <Link href={`/admin/orders?${qs(r.page - 1)}`}>Previous</Link> : <span />}
          {r.page < pages ? <Link href={`/admin/orders?${qs(r.page + 1)}`}>Next</Link> : <span />}
        </nav>
      )}
    </>
  );
}

export default function AdminOrders(props: PageProps<"/admin/orders">) {
  return (
    <Suspense fallback={<p className="admin-sub">Loading orders…</p>}>
      <Body {...props} />
    </Suspense>
  );
}
