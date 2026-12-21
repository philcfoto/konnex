import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, codeState, day, isGate, label, pct, type Marketing } from "@/lib/admin";
import { money } from "@/lib/money";
import { expireOpenCode, issueOpenCode } from "./actions";

export const metadata: Metadata = { title: "Marketing" };

const n = (v: number) => v.toLocaleString("en-GB");

async function Body({ searchParams }: PageProps<"/admin/marketing">) {
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next="/admin/marketing" />;
  const r = await adminApi<Marketing>(gate, "/admin/marketing");
  if (isGate(r)) return <AdminGateView gate={r} next="/admin/marketing" />;
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? sp.error : null;
  const done = typeof sp.done === "string" ? sp.done : null;
  return (
    <>
      <div className="admin-head"><h1>Marketing</h1></div>
      <p className="admin-sub">
        Campaigns are sent from Klaviyo and Twilio; this page reports on them from Konnex&apos;s own records and handles discount codes and segment exports.
      </p>
      {done && <p className="admin-flash ok" role="status">{done}</p>}
      {error && <p className="admin-flash err" role="alert">{error}</p>}

      <div className="admin-grid two">
        <section className="admin-card">
          <h2>Consent</h2>
          <table className="admin-table">
            <thead><tr><th>Channel</th><th className="num">Opted in</th><th className="num">Of customers</th><th className="num">Rate</th></tr></thead>
            <tbody>
              {r.consent.map((c) => (
                <tr key={c.channel}><td>{c.channel === "sms" ? "SMS" : "Email"}</td><td className="num">{n(c.granted)}</td><td className="num">{n(c.total)}</td><td className="num">{pct(c.granted, c.total)}</td></tr>
              ))}
            </tbody>
          </table>
          <h2>Sign-ups</h2>
          <table className="admin-table">
            <thead><tr><th>Channel</th><th>Where</th><th className="num">Total</th><th className="num">Confirmed</th><th className="num">Last 30 days</th></tr></thead>
            <tbody>
              {r.signups.length === 0 && <tr><td colSpan={5}>No sign-ups yet.</td></tr>}
              {r.signups.map((s) => (
                <tr key={`${s.channel}-${s.source}`}><td>{s.channel === "sms" ? "SMS" : "Email"}</td><td>{label(s.source)}</td><td className="num">{n(s.total)}</td><td className="num">{n(s.confirmed)}</td><td className="num">{n(s.last30)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="admin-card">
          <h2>Segments</h2>
          <p className="admin-sub">Download a segment as CSV to load into Klaviyo or another tool. The file holds only customers who have agreed to marketing email, and each download is logged.</p>
          <table className="admin-table">
            <thead><tr><th>Segment</th><th className="num">Customers</th><th className="num">Avg spend</th><th className="num">Avg orders</th><th /></tr></thead>
            <tbody>
              {r.segments.map((s) => (
                <tr key={s.segment}>
                  <td>{label(s.segment)}</td><td className="num">{n(s.customers)}</td><td className="num">{money(s.avgSpend)}</td><td className="num">{s.avgOrders.toFixed(1)}</td>
                  <td>
                    <form method="post" action="/admin/marketing/export">
                      <input type="hidden" name="segment" value={s.segment} />
                      <button type="submit" className="btn ghost small">CSV</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="admin-card">
        <h2>Campaigns</h2>
        <table className="admin-table">
          <thead>
            <tr><th>Campaign</th><th>Channel</th><th className="num">Sent</th><th className="num">Opened</th><th className="num">Clicked</th><th className="num">Orders</th><th className="num">Revenue</th></tr>
          </thead>
          <tbody>
            {r.campaigns.length === 0 && <tr><td colSpan={7}>No campaigns.</td></tr>}
            {r.campaigns.map((c) => (
              <tr key={c.code}>
                <td>{c.name}<div className="admin-sub">{label(c.kind)}</div></td>
                <td>{c.channel === "sms" ? "SMS" : label(c.channel)}</td>
                <td className="num">{n(c.sends)}</td>
                <td className="num">{c.channel === "sms" ? "–" : pct(c.opens, c.sends)}</td>
                <td className="num">{pct(c.clicks, c.sends)}</td>
                <td className="num">{n(c.orders)}</td>
                <td className="num">{money(c.revenue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="admin-card" id="codes">
        <h2>Discount codes</h2>
        <table className="admin-table">
          <thead><tr><th>Kind</th><th className="num">Issued</th><th className="num">Used</th><th className="num">Live</th></tr></thead>
          <tbody>
            {r.codeSummary.map((k) => (
              <tr key={k.kind}><td>{label(k.kind)}</td><td className="num">{n(k.issued)}</td><td className="num">{n(k.redeemed)} ({pct(k.redeemed, k.issued)})</td><td className="num">{n(k.live)}</td></tr>
            ))}
          </tbody>
        </table>
        <h2>Issue a promotion code</h2>
        <form action={issueOpenCode} className="admin-inline">
          <label>Prefix<input name="prefix" placeholder="KONNEX" size={9} maxLength={10} pattern="[A-Za-z0-9]{3,10}" /></label>
          <label>
            <select name="percentOff" defaultValue="10">
              {[5, 10, 15, 20, 25, 30].map((p) => <option key={p} value={p}>{p}% off</option>)}
            </select>
          </label>
          <label>valid for
            <select name="days" defaultValue="14">
              {[3, 7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}
            </select>
          </label>
          <label className="check"><input type="checkbox" name="firstOrderOnly" /> First order only</label>
          <button type="submit" className="btn ghost small">Issue</button>
        </form>
        <p className="admin-sub">Every Konnex code works once. For a goodwill code tied to one customer, use the customer&apos;s page.</p>
        <table className="admin-table">
          <thead><tr><th>Code</th><th>Offer</th><th>For</th><th>Issued</th><th>State</th><th /></tr></thead>
          <tbody>
            {r.codes.length === 0 && <tr><td colSpan={6}>No promotion or goodwill codes yet.</td></tr>}
            {r.codes.map((d) => {
              const state = codeState(d);
              return (
                <tr key={d.code}>
                  <td className="mono">{d.code}</td>
                  <td>{d.percentOff}% · {label(d.kind)}</td>
                  <td>{d.customer ?? "Anyone"}</td>
                  <td>{day(d.issuedAt)}</td>
                  <td><span className={`admin-status s-${state}`}>{label(state)}</span><div className="admin-sub">{state === "used" ? day(d.redeemedAt!) : `${state === "expired" ? "on" : "until"} ${day(d.expiresAt)}`}</div></td>
                  <td>
                    {state === "live" && (
                      <form action={expireOpenCode}>
                        <input type="hidden" name="code" value={d.code} />
                        <button type="submit" className="btn ghost small">Expire</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

export default function AdminMarketing(props: PageProps<"/admin/marketing">) {
  return (
    <Suspense fallback={<p className="admin-sub">Loading marketing…</p>}>
      <Body {...props} />
    </Suspense>
  );
}
