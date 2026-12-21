import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AdminGateView } from "@/components/AdminGateView";
import { adminApi, adminGate, codeState, day, isGate, label, UUID_RE, when, type CustomerDetail } from "@/lib/admin";
import { ApiError } from "@/lib/api";
import { money } from "@/lib/money";
import { addNote, expireCode, issueCode, removeAddress, resync, saveAddress, saveProfile, setConsent } from "./actions";

export const metadata: Metadata = { title: "Customer" };

const onOff = (v: boolean) => <span className={`admin-status ${v ? "s-on" : "s-off"}`}>{v ? "On" : "Off"}</span>;

async function Body({ params, searchParams }: PageProps<"/admin/customers/[ref]">) {
  const { ref } = await params;
  const next = `/admin/customers/${ref}`;
  const gate = await adminGate();
  if (gate.state !== "ok") return <AdminGateView gate={gate} next={next} />;
  if (!UUID_RE.test(ref)) notFound();
  let r: Awaited<ReturnType<typeof adminApi<CustomerDetail>>>;
  try {
    r = await adminApi<CustomerDetail>(gate, `/admin/customers/${ref}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  if (isGate(r)) return <AdminGateView gate={r} next={next} />;
  const c = r;
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? sp.error : null;
  const done = typeof sp.done === "string" ? sp.done : null;
  const m = c.metrics;
  return (
    <>
      <p className="admin-crumb"><Link href="/admin/customers">Customers</Link> / {c.firstName} {c.lastName}</p>
      <div className="admin-head">
        <h1>{c.firstName} {c.lastName}</h1>
        {m?.segment && <span className="admin-status">{label(m.segment)}</span>}
      </div>
      <p className="admin-sub">
        {c.email}{c.phone && ` · ${c.phone}`} · customer since {day(c.since)} · {c.hasLogin ? "has an account" : "guest checkout only"} · ID <span className="mono">{c.ref}</span>
      </p>
      {done && <p className="admin-flash ok" role="status">{done}</p>}
      {error && <p className="admin-flash err" role="alert">{error}</p>}

      <div className="admin-grid two">
        <section className="admin-card">
          <h2>Details</h2>
          <form action={saveProfile} className="admin-form wide">
            <input type="hidden" name="ref" value={c.ref} />
            <div className="admin-form-row">
              <label>First name<input name="firstName" defaultValue={c.firstName} required maxLength={60} autoComplete="off" /></label>
              <label>Last name<input name="lastName" defaultValue={c.lastName} required maxLength={60} autoComplete="off" /></label>
            </div>
            <label>Email
              <input name="email" type="email" defaultValue={c.email} required maxLength={200} readOnly={c.hasLogin} autoComplete="off" />
            </label>
            {c.hasLogin && <p className="admin-sub">This customer signs in with this email. Cognito holds it, so it can&apos;t be changed here yet.</p>}
            <div className="admin-form-row">
              <label>Mobile<input name="phone" type="tel" defaultValue={c.phone ?? ""} placeholder="07700 900123" maxLength={20} autoComplete="off" /></label>
              <label>Date of birth<input name="dateOfBirth" type="date" defaultValue={c.dateOfBirth ?? ""} /></label>
            </div>
            <p className="admin-sub">Changes go to Salesforce and Klaviyo. Konnex owns these fields, so an edit made in Salesforce is overwritten by the next sync. Removing the phone number turns SMS marketing off.</p>
            <div><button className="btn" type="submit">Save details</button></div>
          </form>
        </section>

        <section className="admin-card">
          <h2>Addresses</h2>
          {c.addresses.length === 0 && <p className="admin-sub">No saved addresses. Orders keep their own copy of the address they shipped to.</p>}
          {c.addresses.map((a) => (
            <details key={a.id} className="admin-address">
              <summary>{a.lines}{a.isDefault && <span className="admin-status s-on">Default</span>}</summary>
              <AddressForm refId={c.ref} a={a} />
              <form action={removeAddress}>
                <input type="hidden" name="ref" value={c.ref} />
                <input type="hidden" name="id" value={a.id} />
                <button type="submit" className="btn ghost small">Remove this address</button>
              </form>
            </details>
          ))}
          <details className="admin-address">
            <summary>Add an address</summary>
            <AddressForm refId={c.ref} a={null} />
          </details>
        </section>
      </div>

      <div className="admin-grid two">
        <section className="admin-card">
          <h2>Value</h2>
          {m ? (
            <dl className="admin-dl">
              <dt>Orders</dt><dd>{m.orders}</dd>
              <dt>Lifetime spend</dt><dd>{money(m.spend)}</dd>
              <dt>Average order</dt><dd>{m.aov != null ? money(m.aov) : "–"}</dd>
              <dt>First and last order</dt><dd>{m.firstOrderAt ? `${day(m.firstOrderAt)} to ${day(m.lastOrderAt!)}` : "No orders yet"}</dd>
              <dt>RFM score</dt><dd>{m.r != null ? `R${m.r} F${m.f} M${m.m}` : "–"}</dd>
              <dt>Segments</dt><dd>{c.segments.join(", ") || "–"}</dd>
            </dl>
          ) : <p className="admin-sub">No metrics yet. They are worked out nightly.</p>}
        </section>

        <section className="admin-card">
          <h2>Marketing consent</h2>
          <p className="admin-sub">Change consent only when the customer has asked you to, for example by phone or email. The change is recorded with source &ldquo;admin&rdquo; and sent to Klaviyo and Salesforce.</p>
          <table className="admin-table">
            <tbody>
              {(["email", "sms"] as const).map((ch) => (
                <tr key={ch}>
                  <td>{ch === "email" ? "Email" : "SMS"}</td>
                  <td>{onOff(c.current[ch])}</td>
                  <td>
                    <form action={setConsent} className="admin-inline">
                      <input type="hidden" name="ref" value={c.ref} />
                      <input type="hidden" name="channel" value={ch} />
                      <input type="hidden" name="granted" value={String(!c.current[ch])} />
                      <button type="submit" className="btn ghost small" disabled={ch === "sms" && !c.current.sms && !c.phone}>
                        Turn {c.current[ch] ? "off" : "on"}
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!c.phone && <p className="admin-sub">SMS can&apos;t be turned on without a phone number.</p>}
          <details>
            <summary className="admin-sub">Consent history ({c.consent.length})</summary>
            <table className="admin-table">
              <tbody>
                {c.consent.map((h, i) => (
                  <tr key={i}><td>{when(h.at)}</td><td>{h.channel === "sms" ? "SMS" : "Email"}</td><td>{h.granted ? "Granted" : "Withdrawn"}</td><td>{label(h.source)}</td></tr>
                ))}
              </tbody>
            </table>
          </details>
          <h2>Salesforce and Klaviyo</h2>
          <table className="admin-table">
            <tbody>
              {c.externalRefs.length === 0 && <tr><td>Not synced yet.</td></tr>}
              {c.externalRefs.map((x) => (
                <tr key={x.system}><td>{label(x.system)}</td><td className="mono">{x.externalId}</td><td>{when(x.syncedAt)}</td></tr>
              ))}
            </tbody>
          </table>
          {c.issues.filter((i) => !i.resolved).map((i, n) => (
            <p key={n} className="admin-flash err">{label(i.system)}: {label(i.problem)} ({day(i.foundAt)})</p>
          ))}
          <form action={resync}>
            <input type="hidden" name="ref" value={c.ref} />
            <button type="submit" className="btn ghost small">Send to Salesforce and Klaviyo again</button>
          </form>
        </section>
      </div>

      <section className="admin-card">
        <h2>Orders</h2>
        <table className="admin-table">
          <tbody>
            {c.orders.length === 0 && <tr><td>No orders.</td></tr>}
            {c.orders.map((o) => (
              <tr key={o.orderNumber}>
                <td><Link href={`/admin/orders/${o.orderNumber}`} className="mono">{o.orderNumber}</Link></td>
                <td>{when(o.placedAt)}</td>
                <td><span className={`admin-status s-${o.status}`}>{label(o.status)}</span></td>
                <td>{label(o.channel)}</td>
                <td className="num">{money(o.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="admin-grid two">
        <section className="admin-card">
          <h2>Notes</h2>
          <form action={addNote} className="admin-form wide">
            <input type="hidden" name="ref" value={c.ref} />
            <label><span className="sr-only">New note</span><textarea name="body" rows={3} maxLength={2000} required placeholder="What happened, and what you did" /></label>
            <div><button className="btn" type="submit">Add note</button></div>
          </form>
          {c.notes.length === 0 && <p className="admin-sub">No notes yet.</p>}
          {c.notes.map((n, i) => (
            <div key={i} className="admin-note">
              <div className="admin-sub">{when(n.at)} · {n.author}</div>
              {n.body}
            </div>
          ))}
          <h2>Salesforce cases</h2>
          <table className="admin-table">
            <tbody>
              {c.cases.length === 0 && <tr><td>No cases.</td></tr>}
              {c.cases.map((k, i) => (
                <tr key={i}><td className="mono">{k.caseNumber ?? "–"}</td><td>{k.subject ?? "–"}</td><td>{k.isClosed ? "Closed" : k.status ?? "Open"}</td><td>{k.openedAt ? day(k.openedAt) : ""}</td></tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="admin-card">
          <h2>Discount codes</h2>
          <form action={issueCode} className="admin-inline">
            <input type="hidden" name="ref" value={c.ref} />
            <label>Goodwill code
              <select name="percentOff" defaultValue="10">
                {[5, 10, 15, 20, 25].map((p) => <option key={p} value={p}>{p}% off</option>)}
              </select>
            </label>
            <label>valid for
              <select name="days" defaultValue="30">
                {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}
              </select>
            </label>
            <button type="submit" className="btn ghost small">Issue</button>
          </form>
          <p className="admin-sub">The code is single use and tied to this customer. Give it to them yourself; Konnex doesn&apos;t send it.</p>
          <table className="admin-table">
            <tbody>
              {c.codes.length === 0 && <tr><td>No codes.</td></tr>}
              {c.codes.map((d) => {
                const state = codeState(d);
                return (
                  <tr key={d.code}>
                    <td className="mono">{d.code}</td><td>{d.percentOff}% · {label(d.kind)}</td>
                    <td><span className={`admin-status s-${state}`}>{label(state)}</span><div className="admin-sub">{state === "used" ? day(d.redeemedAt!) : `${state === "expired" ? "on" : "until"} ${day(d.expiresAt)}`}</div></td>
                    <td>
                      {state === "live" && (
                        <form action={expireCode}>
                          <input type="hidden" name="ref" value={c.ref} />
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
          <h2>Recent campaigns</h2>
          <table className="admin-table">
            <tbody>
              {c.campaigns.length === 0 && <tr><td>No campaign sends.</td></tr>}
              {c.campaigns.map((k, i) => (
                <tr key={i}><td>{k.campaign}</td><td>{day(k.sentAt)}</td><td>{k.clicked ? "Clicked" : k.opened ? "Opened" : "Not opened"}</td></tr>
              ))}
            </tbody>
          </table>
          <h2>Admin changes</h2>
          <table className="admin-table">
            <tbody>
              {c.audit.length === 0 && <tr><td>No admin changes.</td></tr>}
              {c.audit.map((a, i) => (
                <tr key={i}><td>{when(a.at)}</td><td>{a.actor}</td><td className="mono">{a.action}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}

function AddressForm({ refId, a }: { refId: string; a: CustomerDetail["addresses"][number] | null }) {
  return (
    <form action={saveAddress} className="admin-form wide">
      <input type="hidden" name="ref" value={refId} />
      <input type="hidden" name="id" value={a?.id ?? ""} />
      <label>Address line 1<input name="line1" defaultValue={a?.line1 ?? ""} required maxLength={100} autoComplete="off" /></label>
      <label>Address line 2<input name="line2" defaultValue={a?.line2 ?? ""} maxLength={100} autoComplete="off" /></label>
      <div className="admin-form-row">
        <label>Town<input name="town" defaultValue={a?.town ?? ""} required maxLength={60} autoComplete="off" /></label>
        <label>County<input name="county" defaultValue={a?.county ?? ""} maxLength={60} autoComplete="off" /></label>
        <label>Postcode<input name="postcode" defaultValue={a?.postcode ?? ""} required maxLength={8} size={9} autoComplete="off" /></label>
      </div>
      <label className="check"><input type="checkbox" name="isDefault" defaultChecked={a?.isDefault ?? false} /> Default address</label>
      <div><button className="btn ghost small" type="submit">{a ? "Save address" : "Add address"}</button></div>
    </form>
  );
}

export default function AdminCustomer(props: PageProps<"/admin/customers/[ref]">) {
  return (
    <Suspense fallback={<p className="admin-sub">Loading the customer…</p>}>
      <Body {...props} />
    </Suspense>
  );
}
