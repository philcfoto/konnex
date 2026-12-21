import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, CARRIERS, day, isGate, label, when, type OrderDetail } from "@/lib/admin";
import { ApiError } from "@/lib/api";
import { money } from "@/lib/money";
import { dispatch } from "./actions";

export const metadata: Metadata = { title: "Order" };

async function Body({ params, searchParams }: PageProps<"/admin/orders/[number]">) {
  const { number } = await params;
  const next = `/admin/orders/${number}`;
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next={next} />;
  if (!/^KX-\d{6,}$/.test(number)) notFound();
  let o: Awaited<ReturnType<typeof adminApi<OrderDetail>>>;
  try {
    o = await adminApi<OrderDetail>(gate, `/admin/orders/${number}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  if (isGate(o)) return <AdminGateView gate={o} next={next} />;
  const order = o;
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? sp.error : null;
  const ship = order.shipTo;
  return (
    <>
      <p className="admin-crumb"><Link href="/admin/orders">Orders</Link> / {order.orderNumber}</p>
      <div className="admin-head">
        <h1 className="mono">{order.orderNumber}</h1>
        <span className={`admin-status s-${order.status}`}>{label(order.status)}</span>
      </div>
      <p className="admin-sub">Placed {when(order.placedAt)} on {order.channel}</p>
      {sp.dispatched && <p className="admin-flash ok" role="status">Marked as dispatched. The order.dispatched event is on its way through the outbox.</p>}
      {error && <p className="admin-flash err" role="alert">{error}</p>}

      <div className="admin-grid two">
        <section className="admin-card">
          <h2>Items</h2>
          <table className="admin-table">
            <thead><tr><th>SKU</th><th>Product</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Total</th></tr></thead>
            <tbody>
              {order.lines.map((l) => (
                <tr key={l.sku}>
                  <td className="mono">{l.sku}</td>
                  <td>{l.name}{l.returned > 0 && <div className="admin-sub">{l.returned} returned</div>}</td>
                  <td className="num">{l.qty}</td>
                  <td className="num">{money(l.unitPrice)}</td>
                  <td className="num">{money(l.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={4}>Subtotal</td><td className="num">{money(order.totals.subtotal)}</td></tr>
              {order.totals.discount > 0 && (
                <tr><td colSpan={4}>Discount{order.discountCode && <> (<span className="mono">{order.discountCode}</span>)</>}</td><td className="num">−{money(order.totals.discount)}</td></tr>
              )}
              <tr><td colSpan={4}>Delivery</td><td className="num">{money(order.totals.delivery)}</td></tr>
              <tr className="total"><td colSpan={4}>Total (incl. {money(order.totals.vat)} VAT)</td><td className="num">{money(order.totals.total)}</td></tr>
            </tfoot>
          </table>
        </section>

        <section className="admin-card">
          <h2>Customer</h2>
          <p>
            <strong>{order.customer.name}</strong><br />
            <a href={`mailto:${order.customer.email}`}>{order.customer.email}</a>
            {order.customer.phone && <><br />{order.customer.phone}</>}
          </p>
          <p className="admin-sub">
            Customer since {day(order.customer.since)}, {order.customer.orders} order{order.customer.orders === 1 ? "" : "s"}.<br />
            <Link href={`/admin/orders?q=${encodeURIComponent(order.customer.email)}`}>All their orders</Link>
          </p>
          <p className="admin-sub">Customer ref (Salesforce and Klaviyo external ID): <span className="mono">{order.customer.ref}</span></p>
          <h2>Delivery address</h2>
          <p>{[ship.name, ship.line1, ship.line2, ship.town, ship.postcode].filter(Boolean).join(", ")}</p>
          {(order.utm.source || order.utm.campaign) && (
            <p className="admin-sub">Came from {[order.utm.source, order.utm.medium, order.utm.campaign].filter(Boolean).join(" / ")}</p>
          )}
        </section>
      </div>

      <div className="admin-grid two">
        <section className="admin-card">
          <h2>Payment</h2>
          {order.payments.length === 0 && <p className="admin-sub">No payment recorded.</p>}
          {order.payments.map((p) => (
            <p key={p.ref}>
              {label(p.provider)} <span className="mono">{p.ref}</span><br />
              <span className="admin-sub">{label(p.status)}, {money(p.amount)}{p.refunded > 0 && `, ${money(p.refunded)} refunded`}, {when(p.at)}</span>
            </p>
          ))}
          <p className="admin-sub">Card details never reach Konnex; Stripe holds them.</p>
        </section>

        <section className="admin-card">
          <h2>Shipping</h2>
          {order.shipments.map((s) => (
            <p key={s.trackingRef}>
              {s.carrier} {label(s.service)}, <span className="mono">{s.trackingRef}</span><br />
              <span className="admin-sub">Dispatched {when(s.dispatchedAt)}{s.deliveredAt && `, delivered ${when(s.deliveredAt)}`}</span>
            </p>
          ))}
          {order.canDispatch ? (
            <form action={dispatch} className="admin-form">
              <input type="hidden" name="orderNumber" value={order.orderNumber} />
              <label>Carrier
                <select name="carrier" required defaultValue="Royal Mail">
                  {CARRIERS.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label>Service
                <select name="service" defaultValue={order.totals.delivery > 495 ? "next_day" : "standard"}>
                  <option value="standard">Standard</option>
                  <option value="next_day">Next day</option>
                  <option value="click_collect">Click and collect</option>
                </select>
              </label>
              <label>Tracking number
                <input name="trackingRef" required pattern="[A-Za-z0-9\-]{6,40}" placeholder="e.g. RM123456785GB" />
              </label>
              <button className="btn" type="submit">Mark as dispatched</button>
            </form>
          ) : (
            order.shipments.length === 0 && <p className="admin-sub">Only paid orders can be dispatched.</p>
          )}
          {order.returns.length > 0 && (
            <>
              <h2>Returns</h2>
              {order.returns.map((r, i) => (
                <p key={i} className="admin-sub">{r.qty} × <span className="mono">{r.sku}</span>, {label(r.reason)}, {money(r.refund)} refunded, {day(r.receivedAt)}</p>
              ))}
            </>
          )}
        </section>
      </div>

      <div className="admin-grid two">
        <section className="admin-card">
          <h2>Events</h2>
          <p className="admin-sub">Rows this order wrote to the transactional outbox, and when the relay copied them to the event table.</p>
          <table className="admin-table">
            <tbody>
              {order.events.length === 0 && <tr><td>No events (seeded orders predate the outbox).</td></tr>}
              {order.events.map((e, i) => (
                <tr key={i}><td className="mono">{e.type}</td><td>{when(e.at)}</td><td>{e.relayedAt ? "relayed" : "pending"}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="admin-card">
          <h2>Admin changes</h2>
          <table className="admin-table">
            <tbody>
              {order.audit.length === 0 && <tr><td>No admin changes.</td></tr>}
              {order.audit.map((a, i) => (
                <tr key={i}><td>{when(a.at)}</td><td>{a.actor}</td><td className="mono">{a.action}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}

export default function AdminOrder(props: PageProps<"/admin/orders/[number]">) {
  return (
    <Suspense fallback={<p className="admin-sub">Loading the order…</p>}>
      <Body {...props} />
    </Suspense>
  );
}
