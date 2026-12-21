import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, day, isGate, label, PRODUCT_STATUSES, type ProductList } from "@/lib/admin";
import { money } from "@/lib/money";

export const metadata: Metadata = { title: "Products" };

const range = (from: number | null, to: number | null) =>
  from == null ? "–" : from === to ? money(from) : `${money(from)} to ${money(to!)}`;

async function Body({ searchParams }: PageProps<"/admin/products">) {
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next="/admin/products" />;
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const status = typeof sp.status === "string" && (PRODUCT_STATUSES as readonly string[]).includes(sp.status) ? sp.status : "";
  const category = typeof sp.category === "string" && /^[a-z0-9-]+$/.test(sp.category) ? sp.category : "";
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);
  const qs = (p: number) =>
    new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(category ? { category } : {}), ...(p > 1 ? { page: String(p) } : {}) }).toString();
  const r = await adminApi<ProductList>(gate, `/admin/products?${qs(page)}`);
  if (isGate(r)) return <AdminGateView gate={r} next="/admin/products" />;
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  return (
    <>
      <div className="admin-head"><h1>Products</h1></div>
      <form className="admin-filters" method="get" action="/admin/products" role="search">
        <label>
          <span className="sr-only">Search</span>
          <input type="search" name="q" defaultValue={q} placeholder="Name, brand or SKU" />
        </label>
        <label>
          <span className="sr-only">Category</span>
          <select name="category" defaultValue={category}>
            <option value="">Any category</option>
            {r.categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </select>
        </label>
        <label>
          <span className="sr-only">Status</span>
          <select name="status" defaultValue={status}>
            <option value="">Any status</option>
            {PRODUCT_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </select>
        </label>
        <button className="btn" type="submit">Search</button>
        {(q || status || category) && <Link href="/admin/products">Clear</Link>}
      </form>
      <p className="admin-sub">{r.total} product{r.total === 1 ? "" : "s"}{pages > 1 && `, page ${r.page} of ${pages}`}</p>
      <div className="admin-card flush">
        <table className="admin-table">
          <thead>
            <tr><th>Product</th><th>Category</th><th>Status</th><th className="num">Variants</th><th className="num">Price</th><th className="num">Available</th><th>Updated</th></tr>
          </thead>
          <tbody>
            {r.products.length === 0 && <tr><td colSpan={7}>No products match.</td></tr>}
            {r.products.map((p) => (
              <tr key={p.slug}>
                <td>
                  <Link href={`/admin/products/${p.slug}`}>{p.name}</Link>
                  <div className="admin-sub">{p.brand}{p.isNew && " · New"}</div>
                </td>
                <td>{p.category ?? "–"}</td>
                <td><span className={`admin-status s-${p.status}`}>{label(p.status)}</span></td>
                <td className="num">{p.variants}</td>
                <td className="num">{range(p.priceFrom, p.priceTo)}</td>
                <td className="num">{p.available}</td>
                <td>{day(p.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav className="admin-pager" aria-label="Pages">
          {r.page > 1 ? <Link href={`/admin/products?${qs(r.page - 1)}`}>Previous</Link> : <span />}
          {r.page < pages ? <Link href={`/admin/products?${qs(r.page + 1)}`}>Next</Link> : <span />}
        </nav>
      )}
    </>
  );
}

export default function AdminProducts(props: PageProps<"/admin/products">) {
  return (
    <Suspense fallback={<p className="admin-sub">Loading products…</p>}>
      <Body {...props} />
    </Suspense>
  );
}
