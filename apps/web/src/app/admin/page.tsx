import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, day, isGate, label, type Dashboard } from "@/lib/admin";
import { money } from "@/lib/money";

export const metadata: Metadata = { title: "Dashboard" };

const WINDOWS = [7, 30, 90] as const;
const int = new Intl.NumberFormat("en-GB");

function change(now: number, prev: number): string | null {
  if (!prev) return null;
  const pct = Math.round(((now - prev) / prev) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}% on the previous period`;
}

function Tile({ name, value, note }: { name: string; value: string; note?: string | null }) {
  return (
    <div className="admin-tile">
      <div className="admin-tile-name">{name}</div>
      <div className="admin-tile-value">{value}</div>
      {note && <div className="admin-tile-note">{note}</div>}
    </div>
  );
}

/** Revenue per day: one series, one hue, a native tooltip on every bar. */
function RevenueChart({ data }: { data: Dashboard["byDay"] }) {
  const w = 720, h = 180, pad = { l: 56, r: 8, t: 8, b: 24 };
  const max = Math.max(1, ...data.map((d) => d.revenue));
  const step = (w - pad.l - pad.r) / data.length;
  const bar = Math.max(1, step - 2);
  const y = (v: number) => pad.t + (h - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, max / 2, max];
  const labelEvery = Math.ceil(data.length / 6);
  return (
    <figure className="admin-chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Revenue per day">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="axis">{money(t).replace(/\.\d\d$/, "")}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.l + i * step + 1;
          const top = y(d.revenue);
          return (
            <g key={d.day}>
              <rect x={x} y={pad.t} width={step} height={h - pad.t - pad.b} className="hit">
                <title>{`${day(d.day)}: ${money(d.revenue)} from ${d.orders} order${d.orders === 1 ? "" : "s"}`}</title>
              </rect>
              {d.revenue > 0 && <rect x={x} y={top} width={bar} height={h - pad.b - top} rx={Math.min(2, bar / 2)} className="bar" />}
              {i % labelEvery === 0 && (
                <text x={x + bar / 2} y={h - 6} textAnchor="middle" className="axis">{day(d.day).replace(/ \d{4}$/, "")}</text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="sr-only">Daily revenue; the orders table below has the figures.</figcaption>
    </figure>
  );
}

async function Body({ searchParams }: PageProps<"/admin">) {
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next="/admin" />;
  const sp = await searchParams;
  const days = WINDOWS.find((d) => String(d) === sp.days) ?? 30;
  const d = await adminApi<Dashboard>(gate, `/admin/dashboard?days=${days}`);
  if (isGate(d)) return <AdminGateView gate={d} next="/admin" />;
  const k = d.kpis;
  return (
    <>
      <div className="admin-head">
        <h1>Dashboard</h1>
        <div className="admin-seg" role="group" aria-label="Period">
          {WINDOWS.map((w) => (
            <Link key={w} href={`/admin?days=${w}`} aria-current={w === days ? "page" : undefined}>{w} days</Link>
          ))}
        </div>
      </div>
      <p className="admin-sub">{day(d.window.from)} to {day(d.window.to)}. Cancelled and unpaid orders are left out.</p>

      <section className="admin-tiles">
        <Tile name="Revenue" value={money(k.revenue)} note={change(k.revenue, k.revenuePrev)} />
        <Tile name="Orders" value={int.format(k.orders)} note={change(k.orders, k.ordersPrev)} />
        <Tile name="Average order" value={money(k.aov)} />
        <Tile name="New customers" value={int.format(k.customersNew)} note={`${int.format(k.signups)} offer sign-ups`} />
      </section>

      {(d.toDispatch > 0 || d.integration.openIssues > 0 || d.integration.outboxPending > 0) && (
        <section className="admin-alerts" aria-label="Needs attention">
          {d.toDispatch > 0 && (
            <Link href="/admin/orders?status=paid" className="admin-alert">
              <strong>{d.toDispatch}</strong> paid order{d.toDispatch === 1 ? "" : "s"} waiting to dispatch
            </Link>
          )}
          {d.integration.openIssues > 0 && (
            <Link href="/admin/integrations" className="admin-alert warn"><strong>{d.integration.openIssues}</strong> open integration issue{d.integration.openIssues === 1 ? "" : "s"} (Salesforce, Klaviyo)</Link>
          )}
          {d.integration.outboxPending > 0 && (
            <Link href="/admin/integrations#outbox" className="admin-alert warn">
              <strong>{d.integration.outboxPending}</strong> outbox event{d.integration.outboxPending === 1 ? "" : "s"} not yet relayed
              {d.integration.outboxOldestMinutes != null && `, oldest ${d.integration.outboxOldestMinutes} min`}
            </Link>
          )}
        </section>
      )}

      <section className="admin-card">
        <h2>Revenue per day</h2>
        <RevenueChart data={d.byDay} />
      </section>

      <div className="admin-grid">
        <section className="admin-card">
          <h2>Top products</h2>
          <table className="admin-table">
            <thead><tr><th>Product</th><th className="num">Units</th><th className="num">Revenue</th></tr></thead>
            <tbody>
              {d.topProducts.map((p) => (
                <tr key={p.product}><td>{p.product}</td><td className="num">{p.units}</td><td className="num">{money(p.revenue)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="admin-card">
          <h2>By channel</h2>
          <table className="admin-table">
            <thead><tr><th>Channel</th><th className="num">Orders</th><th className="num">Revenue</th></tr></thead>
            <tbody>
              {d.byChannel.map((c) => (
                <tr key={c.channel}><td>{c.channel}</td><td className="num">{c.orders}</td><td className="num">{money(c.revenue)}</td></tr>
              ))}
            </tbody>
          </table>
          <h2>Orders by status</h2>
          <table className="admin-table">
            <tbody>
              {d.byStatus.map((s) => (
                <tr key={s.status}>
                  <td><Link href={`/admin/orders?status=${s.status}`}><span className={`admin-status s-${s.status}`}>{label(s.status)}</span></Link></td>
                  <td className="num">{s.orders}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="admin-card">
          <h2>Low stock</h2>
          <p className="admin-sub">Variants that sold in the last 90 days with 3 or fewer left, or under 3 weeks of cover.</p>
          <table className="admin-table">
            <thead><tr><th>SKU</th><th>Product</th><th className="num">Left</th><th className="num">Days</th></tr></thead>
            <tbody>
              {d.lowStock.length === 0 && <tr><td colSpan={4}>Nothing low right now.</td></tr>}
              {d.lowStock.map((s) => (
                <tr key={s.sku}>
                  <td className="mono">{s.sku}</td>
                  <td>{s.product}<div className="admin-sub">{s.option}</div></td>
                  <td className="num">{s.available}</td>
                  <td className="num">{s.daysOfCover ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <details className="admin-card">
        <summary>Daily figures as a table</summary>
        <table className="admin-table">
          <thead><tr><th>Day</th><th className="num">Orders</th><th className="num">Revenue</th></tr></thead>
          <tbody>
            {d.byDay.map((r) => (
              <tr key={r.day}><td>{day(r.day)}</td><td className="num">{r.orders}</td><td className="num">{money(r.revenue)}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

export default function AdminDashboard(props: PageProps<"/admin">) {
  return (
    <Suspense fallback={<p className="admin-sub">Loading the dashboard…</p>}>
      <Body {...props} />
    </Suspense>
  );
}
