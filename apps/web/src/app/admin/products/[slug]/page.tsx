import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, day, isGate, label, pounds, PRODUCT_STATUSES, when, type ProductDetail } from "@/lib/admin";
import { ApiError } from "@/lib/api";
import { money } from "@/lib/money";
import { adjustStock, savePrice, saveProduct } from "./actions";

export const metadata: Metadata = { title: "Product" };

async function Body({ params, searchParams }: PageProps<"/admin/products/[slug]">) {
  const { slug } = await params;
  const next = `/admin/products/${slug}`;
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next={next} />;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) notFound();
  let r: Awaited<ReturnType<typeof adminApi<ProductDetail>>>;
  try {
    r = await adminApi<ProductDetail>(gate, `/admin/products/${slug}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  if (isGate(r)) return <AdminGateView gate={r} next={next} />;
  const p = r;
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? sp.error : null;
  const done = typeof sp.done === "string" ? sp.done : null;
  const wh = p.warehouses[0]?.code ?? "DC1";
  return (
    <>
      <p className="admin-crumb"><Link href="/admin/products">Products</Link> / {p.name}</p>
      <div className="admin-head">
        <h1>{p.name}</h1>
        <span className={`admin-status s-${p.status}`}>{label(p.status)}</span>
      </div>
      <p className="admin-sub">
        {p.brand} · {p.categories.join(", ")} · updated {when(p.updatedAt)}
        {p.status === "live" && <> · <Link href={`/p/${p.slug}`} prefetch={false}>View in shop</Link></>}
      </p>
      {done && <p className="admin-flash ok" role="status">{done} The storefront refreshes its catalogue straight away.</p>}
      {error && <p className="admin-flash err" role="alert">{error}</p>}

      <section className="admin-card">
        <h2>Details</h2>
        <form action={saveProduct} className="admin-form wide">
          <input type="hidden" name="slug" value={p.slug} />
          <label>Name<input name="name" defaultValue={p.name} required minLength={3} maxLength={120} /></label>
          <label>Tagline<input name="tagline" defaultValue={p.tagline ?? ""} maxLength={200} /></label>
          <label>Description<textarea name="description" defaultValue={p.description ?? ""} maxLength={4000} rows={5} /></label>
          <div className="admin-form-row">
            <label>Status
              <select name="status" defaultValue={p.status}>
                {PRODUCT_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
              </select>
            </label>
            <label className="check"><input type="checkbox" name="isNew" defaultChecked={p.isNew} /> Show a &ldquo;New&rdquo; badge</label>
          </div>
          <p className="admin-sub">Only live products appear in the shop. The URL (/p/{p.slug}) doesn&apos;t change.</p>
          <div><button className="btn" type="submit">Save details</button></div>
        </form>
      </section>

      <section className="admin-card">
        <h2>Variants, prices and stock</h2>
        <p className="admin-sub">
          Prices in pounds, including VAT. A was price shows the variant as on sale. Stock changes are booked against {p.warehouses.find((w) => w.code === wh)?.name ?? wh}: a
          positive number adds stock (a delivery is a receipt), a negative number removes it. Reserved units are held by unpaid checkouts.
        </p>
        <table className="admin-table variants">
          <thead>
            <tr><th>SKU</th><th>Option</th><th>Price and was price</th><th className="num">On hand</th><th className="num">Reserved</th><th className="num">Sold 90d</th><th>Book stock in or out</th></tr>
          </thead>
          <tbody>
            {p.variants.map((v) => (
              <tr key={v.sku} className={v.status !== "live" ? "muted" : undefined}>
                <td className="mono">{v.sku}</td>
                <td>{v.colour} / {v.size}{v.status !== "live" && <div className="admin-sub">{label(v.status)}</div>}</td>
                <td>
                  <form action={savePrice} className="admin-inline">
                    <input type="hidden" name="slug" value={p.slug} />
                    <input type="hidden" name="sku" value={v.sku} />
                    <label><span className="sr-only">Price for {v.sku}</span><input name="amount" inputMode="decimal" defaultValue={pounds(v.price)} required size={7} /></label>
                    <label><span className="sr-only">Was price for {v.sku}</span><input name="was" inputMode="decimal" defaultValue={pounds(v.was)} placeholder="was" size={7} /></label>
                    <button type="submit" className="btn ghost small">Save</button>
                  </form>
                </td>
                <td className="num">{v.onHand}</td>
                <td className="num">{v.reserved}</td>
                <td className="num">{v.sold90d}</td>
                <td>
                  <form action={adjustStock} className="admin-inline">
                    <input type="hidden" name="slug" value={p.slug} />
                    <input type="hidden" name="sku" value={v.sku} />
                    <input type="hidden" name="warehouse" value={wh} />
                    <label><span className="sr-only">Quantity for {v.sku}</span><input name="quantity" inputMode="numeric" placeholder="+/−" required size={4} /></label>
                    <label>
                      <span className="sr-only">Reason for {v.sku}</span>
                      <select name="reason" defaultValue="receipt">
                        <option value="receipt">Receipt</option>
                        <option value="adjustment">Adjustment</option>
                      </select>
                    </label>
                    <label><span className="sr-only">Reference for {v.sku}</span><input name="reference" placeholder="PO or note" size={9} maxLength={60} /></label>
                    <button type="submit" className="btn ghost small">Apply</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="admin-grid two">
        <section className="admin-card">
          <h2>Recent stock movements</h2>
          <table className="admin-table">
            <tbody>
              {p.movements.length === 0 && <tr><td>No movements yet.</td></tr>}
              {p.movements.map((m, i) => (
                <tr key={i}>
                  <td>{when(m.at)}</td><td className="mono">{m.sku}</td><td>{label(m.reason)}{m.reference && <div className="admin-sub">{m.reference}</div>}</td>
                  <td className="num">{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="admin-card">
          <h2>Price history</h2>
          <table className="admin-table">
            <tbody>
              {p.priceHistory.length === 0 && <tr><td>No earlier prices.</td></tr>}
              {p.priceHistory.map((h, i) => (
                <tr key={i}>
                  <td className="mono">{h.sku}</td><td className="num">{money(h.amount)}{h.was != null && <div className="admin-sub">was {money(h.was)}</div>}</td>
                  <td>{day(h.from)} to {h.to ? day(h.to) : "now"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>Admin changes</h2>
          <table className="admin-table">
            <tbody>
              {p.audit.length === 0 && <tr><td>No admin changes.</td></tr>}
              {p.audit.map((a, i) => (
                <tr key={i}><td>{when(a.at)}</td><td>{a.actor}</td><td className="mono">{a.action}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}

export default function AdminProduct(props: PageProps<"/admin/products/[slug]">) {
  return (
    <Suspense fallback={<p className="admin-sub">Loading the product…</p>}>
      <Body {...props} />
    </Suspense>
  );
}
