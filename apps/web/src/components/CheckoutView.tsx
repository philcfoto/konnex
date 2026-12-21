"use client";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import type { Stripe } from "@stripe/stripe-js";
import { loadStripe } from "@stripe/stripe-js/pure";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { archLog, identify, itemFromLine, sessionId, track } from "@/lib/analytics";
import { money, pounds } from "@/lib/money";
import { computeTotals, STANDARD_DELIVERY, NEXT_DAY_DELIVERY, FREE_DELIVERY_FROM } from "@/lib/pricing";
import type { Shipping, Totals } from "@/lib/types";
import { saveWelcome } from "@/lib/welcome";
import { useBasket } from "./Providers";
import { DiscountBox, Summary, useDiscount } from "./Summary";

type Created = { mode: "stripe" | "simulated"; orderNumber: string; totals: Totals; code: string | null; clientSecret: string | null };

let stripePromise: Promise<Stripe | null> | null = null;
const getStripe = () => (stripePromise ??= loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? ""));

function StripePay({ created }: { created: Created }) {
  const stripe = useStripe();
  const elements = useElements();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!stripe || !elements) return;
        setBusy(true);
        archLog({ name: "stripe.confirmPayment", detail: "Card details go from the browser straight to Stripe (PCI SAQ A); 3D Secure if the bank asks", dests: [{ name: "Stripe" }] });
        const { error } = await stripe.confirmPayment({
          elements,
          confirmParams: { return_url: `${location.origin}/api/checkout/return` },
        });
        // Only reached on an immediate error; success redirects to return_url.
        setErr(error.message ?? "Payment failed.");
        setBusy(false);
      }}
    >
      <fieldset>
        <legend>Payment</legend>
        <PaymentElement options={{ layout: "tabs" }} />
        <div className="cards-help">Stripe test mode: <code>4242 4242 4242 4242</code> succeeds, <code>4000 0027 6000 3184</code> asks for 3D Secure, <code>4000 0000 0000 9995</code> is declined.</div>
      </fieldset>
      {err && <p className="msg" role="alert" style={{ color: "var(--sale)" }}>{err}</p>}
      <button className="btn block accent" type="submit" disabled={!stripe || busy}>{busy ? "Processing…" : `Pay ${money(created.totals.total)}`}</button>
    </form>
  );
}

function SimulatedPay({ created, onDone }: { created: Created; onDone: () => void }) {
  const router = useRouter();
  const [card, setCard] = useState("");
  const [exp, setExp] = useState("");
  const [cvc, setCvc] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [threeDs, setThreeDs] = useState(false);

  async function pay(threeDsPassed?: boolean) {
    setBusy(true);
    setErr("");
    const res = await fetch("/api/checkout/simulate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orderNumber: created.orderNumber, card: card.replace(/\s/g, ""), threeDsPassed, sessionId: sessionId() }),
    });
    const d = (await res.json().catch(() => ({ error: "Something went wrong on our side. Please try again." }))) as { status?: string; message?: string; error?: string };
    setBusy(false);
    if (d.status === "requires_action") {
      archLog({ name: "payment_intent.requires_action", detail: "Bank asks for 3D Secure (Strong Customer Authentication)", dests: [{ name: "Stripe (simulated)" }] });
      setThreeDs(true);
      return;
    }
    if (d.status === "succeeded") {
      archLog({ name: "payment_intent.succeeded", detail: `Order ${created.orderNumber} marked paid in one transaction: payment row, stock ledger, code redeemed, order.paid in the outbox`, dests: [{ name: "PostgreSQL", server: true }, { name: "event_outbox", server: true }] });
      onDone();
      router.push(`/order/${created.orderNumber}`);
      return;
    }
    setErr(d.message ?? d.error ?? "Payment failed.");
  }

  return (
    <form
      className="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (card.replace(/\s/g, "").length !== 16) return setErr("Enter a 16-digit card number");
        if (!/^\d{2} ?\/ ?\d{2}$/.test(exp)) return setErr("Enter expiry as MM / YY");
        if (!/^\d{3,4}$/.test(cvc)) return setErr("Enter the 3 or 4 digit code");
        void pay();
      }}
    >
      <fieldset>
        <legend>Payment (simulated Stripe test mode)</legend>
        <div className="field">
          <label htmlFor="card">Card number</label>
          <input id="card" inputMode="numeric" autoComplete="cc-number" placeholder="4242 4242 4242 4242" maxLength={19}
            value={card} onChange={(e) => setCard(e.target.value.replace(/[^\d]/g, "").slice(0, 16).replace(/(\d{4})(?=\d)/g, "$1 "))}
            onBlur={() => card && track("add_payment_info", { currency: "GBP", value: pounds(created.totals.net), payment_type: "Card", coupon: created.code ?? undefined }, "card")} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div className="field"><label htmlFor="exp">Expiry</label><input id="exp" inputMode="numeric" autoComplete="cc-exp" placeholder="MM / YY" maxLength={7} value={exp}
            onChange={(e) => { const d = e.target.value.replace(/[^\d]/g, "").slice(0, 4); setExp(d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d); }} /></div>
          <div className="field"><label htmlFor="cvc">CVC</label><input id="cvc" inputMode="numeric" autoComplete="cc-csc" placeholder="123" maxLength={4} value={cvc} onChange={(e) => setCvc(e.target.value.replace(/[^\d]/g, ""))} /></div>
        </div>
        <div className="cards-help">No Stripe keys are set, so payment is simulated with Stripe&apos;s test cards: <code>4242 4242 4242 4242</code> succeeds, <code>4000 0027 6000 3184</code> asks for 3D Secure, <code>4000 0000 0000 9995</code> is declined. Any future expiry and any CVC.</div>
      </fieldset>
      {err && <p className="msg" role="alert" style={{ color: "var(--sale)", margin: 0 }}>{err}</p>}
      <button className="btn block accent" type="submit" disabled={busy}>{busy ? "Processing…" : `Pay ${money(created.totals.total)}`}</button>
      {threeDs && (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="tdsTitle">
            <h3 id="tdsTitle">3D Secure check</h3>
            <p>Your bank wants to confirm this payment of {money(created.totals.total)}. In production this is the bank&apos;s own page, opened by Stripe.</p>
            <div className="btns">
              <button className="btn" type="button" autoFocus onClick={() => { setThreeDs(false); void pay(true); }}>Complete authentication</button>
              <button className="btn ghost" type="button" onClick={() => { setThreeDs(false); void pay(false); }}>Fail authentication</button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}

const ERRORS: Record<string, string> = {
  payment: "The payment didn't go through. You haven't been charged; please try again.",
  expired: "That checkout expired. Please check your details and try again.",
};

export function CheckoutView() {
  const { lines, ready, clear } = useBasket();
  const [shipping, setShipping] = useState<Shipping>("standard");
  const [created, setCreated] = useState<Created | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [formErr, setFormErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const d = useDiscount();
  const t = computeTotals(lines, d.applied?.percentOff ?? 0, shipping);
  const began = useRef(false);

  useEffect(() => {
    const e = new URLSearchParams(location.search).get("error");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (e && ERRORS[e]) setFormErr(ERRORS[e]);
  }, []);

  useEffect(() => {
    if (!ready || began.current || !lines.length) return;
    began.current = true;
    track("begin_checkout", { currency: "GBP", value: pounds(t.net), coupon: d.applied?.code, items: lines.map((l) => itemFromLine(l)) }, `${lines.length} lines · ${money(t.total)}`);
  }, [ready, lines, t.net, t.total, d.applied]);

  if (!ready) return <h1 className="page-title">Checkout</h1>;
  if (!lines.length && !created) {
    return (
      <>
        <h1 className="page-title">Checkout</h1>
        <div className="empty"><p>Your basket is empty.</p><Link className="btn" href="/shop">Start shopping</Link></div>
      </>
    );
  }

  async function submit(form: HTMLFormElement) {
    const f = new FormData(form);
    const get = (k: string) => String(f.get(k) ?? "").trim();
    const errs: Record<string, string> = {};
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(get("email"))) errs.email = "Enter a valid email address";
    if (get("name").length < 2) errs.name = "Enter your full name";
    if (!/^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i.test(get("postcode"))) errs.postcode = "Enter a full UK postcode";
    if (get("line1").length < 2) errs.line1 = "Enter the first line of your address";
    if (get("town").length < 2) errs.town = "Enter your town or city";
    if (get("phone") && !/^(\+447|07)\d{9}$/.test(get("phone").replace(/[\s()-]/g, ""))) errs.phone = "Enter a UK mobile number, like 07700 900123";
    setFieldErr(errs);
    setFormErr("");
    if (Object.keys(errs).length) {
      form.querySelector<HTMLElement>(`#${Object.keys(errs)[0]}`)?.focus();
      return;
    }
    const utm = Object.fromEntries(
      ["source", "medium", "campaign"].map((k) => [k, sessionStorage.getItem(`kx-utm-${k}`) ?? undefined]).filter(([, v]) => v),
    );
    setBusy(true);
    const res = await fetch("/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: get("email"), name: get("name"), phone: get("phone"), line1: get("line1"), line2: get("line2"), town: get("town"),
        postcode: get("postcode"), shipping, code: d.applied?.code ?? null, marketingEmail: f.get("mkt") === "on",
        marketingSms: f.get("sms") === "on", sessionId: sessionId(), utm,
      }),
    });
    const data = (await res.json().catch(() => ({ error: "Something went wrong on our side. Please try again." }))) as Created & { error?: string; field?: string };
    setBusy(false);
    if (!res.ok) {
      if (data.field) setFieldErr({ [data.field]: data.error ?? "Check this field" });
      if (data.field === "code") d.remove();
      setFormErr(data.error ?? "Something went wrong.");
      return;
    }
    archLog({
      name: "POST /api/checkout",
      detail: `Order ${data.orderNumber} created as pending_payment and stock reserved in one transaction${data.mode === "stripe" ? "; Stripe PaymentIntent created (test mode)" : ""}`,
      dests: [{ name: "PostgreSQL", server: true }, { name: "Stripe", server: true, blocked: data.mode !== "stripe" }],
    });
    identify(get("email"), "checkout");
    track("add_shipping_info", { currency: "GBP", value: pounds(data.totals.net), shipping_tier: shipping === "next_day" ? "Next day" : "Standard", coupon: data.code ?? undefined, items: lines.map((l) => itemFromLine(l)) }, shipping);
    setCreated(data);
  }

  const err = (k: string) => fieldErr[k] && <span className="msg" id={`${k}Msg`}>{fieldErr[k]}</span>;
  const fieldCls = (k: string) => "field" + (fieldErr[k] ? " err" : "");
  const summaryTotals = created?.totals ?? t;

  return (
    <>
      <h1 className="page-title">Checkout</h1>
      <div className="checkout-wrap">
        <div>
          {formErr && <p className="stockmsg out" role="alert">{formErr}</p>}
          <form className="form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }} aria-describedby={formErr ? undefined : undefined}>
            <fieldset disabled={!!created}>
              <legend>Contact</legend>
              <div className={fieldCls("email")}>
                <label htmlFor="email">Email</label>
                <input id="email" name="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!fieldErr.email} aria-describedby="emailMsg" />
                {err("email")}
              </div>
              <label className="toggle"><input type="checkbox" name="mkt" /> Email me offers and new kit</label>
            </fieldset>
            <fieldset disabled={!!created}>
              <legend>Delivery address</legend>
              <div className={fieldCls("name")}><label htmlFor="name">Full name</label><input id="name" name="name" autoComplete="name" aria-invalid={!!fieldErr.name} aria-describedby="nameMsg" />{err("name")}</div>
              <div className={fieldCls("postcode")}><label htmlFor="postcode">Postcode</label><input id="postcode" name="postcode" autoComplete="postal-code" placeholder="LA22 9JU" style={{ textTransform: "uppercase" }} aria-invalid={!!fieldErr.postcode} aria-describedby="postcodeMsg" />{err("postcode")}</div>
              <div className={fieldCls("line1")}><label htmlFor="line1">Address line 1</label><input id="line1" name="line1" autoComplete="address-line1" aria-invalid={!!fieldErr.line1} aria-describedby="line1Msg" />{err("line1")}</div>
              <div className="field"><label htmlFor="line2">Address line 2 (optional)</label><input id="line2" name="line2" autoComplete="address-line2" /></div>
              <div className={fieldCls("town")}><label htmlFor="town">Town or city</label><input id="town" name="town" autoComplete="address-level2" aria-invalid={!!fieldErr.town} aria-describedby="townMsg" />{err("town")}</div>
              <div className={fieldCls("phone")}>
                <label htmlFor="phone">Mobile (optional, for delivery texts)</label>
                <input id="phone" name="phone" type="tel" autoComplete="tel" placeholder="07700 900123" aria-invalid={!!fieldErr.phone} aria-describedby="phoneHint phoneMsg" />
                <span className="hint" id="phoneHint">Use an Ofcom drama number like 07700 900123 in this demo.</span>
                {err("phone")}
              </div>
              <label className="toggle"><input type="checkbox" name="sms" /> Text me offers. Reply STOP to opt out.</label>
            </fieldset>
            <fieldset disabled={!!created}>
              <legend>Delivery</legend>
              <label className="radio">
                <input type="radio" name="ship" value="standard" checked={shipping === "standard"} onChange={() => setShipping("standard")} />
                <span>Standard, 3 to 5 days</span><strong>{t.net >= FREE_DELIVERY_FROM ? "Free" : money(STANDARD_DELIVERY)}</strong>
              </label>
              <label className="radio">
                <input type="radio" name="ship" value="next_day" checked={shipping === "next_day"} onChange={() => setShipping("next_day")} />
                <span>Next day</span><strong>{money(NEXT_DAY_DELIVERY)}</strong>
              </label>
            </fieldset>
            {!created && <button className="btn block accent" type="submit" disabled={busy}>{busy ? "Reserving your items…" : "Continue to payment"}</button>}
          </form>
          {created && (
            <div style={{ marginTop: 12 }}>
              <p className="note">Order <strong>{created.orderNumber}</strong> is reserved for you. <button className="link" type="button" onClick={() => setCreated(null)}>Edit details</button></p>
              {created.mode === "stripe" && created.clientSecret ? (
                <Elements stripe={getStripe()} options={{ clientSecret: created.clientSecret, appearance: { theme: "stripe", variables: { colorPrimary: "#1f4d3a" } } }}>
                  <StripePay created={created} />
                </Elements>
              ) : (
                <SimulatedPay created={created} onDone={() => { clear(); saveWelcome({ applied: null }); }} />
              )}
            </div>
          )}
        </div>
        <Summary t={summaryTotals} code={created?.code ?? d.applied?.code}>
          {!created && <DiscountBox d={d} />}
        </Summary>
      </div>
    </>
  );
}
