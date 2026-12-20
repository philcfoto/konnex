"use client";
import { useEffect, useState } from "react";
import { archLog } from "@/lib/analytics";
import { money } from "@/lib/money";
import { FREE_DELIVERY_FROM } from "@/lib/pricing";
import type { Totals } from "@/lib/types";
import { loadWelcome, saveWelcome } from "@/lib/welcome";

export type Applied = { code: string; percentOff: number } | null;

/**
 * Keeps the applied discount code in browser state and checks it with the
 * server. The checkout transaction checks it again; this is only for display.
 */
export function useDiscount(email?: string) {
  const [applied, setApplied] = useState<Applied>(null);
  const [error, setError] = useState("");

  async function apply(raw: string, quiet = false) {
    setError("");
    const res = await fetch("/api/discount", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: raw, ...(email ? { email } : {}) }),
    });
    const d = (await res.json()) as { ok: boolean; code?: string; percentOff?: number; reason?: string };
    archLog({ name: "POST /api/discount", detail: d.ok ? `${d.code} valid: ${d.percentOff}% off` : `Rejected: ${d.reason}`, dests: [{ name: "PostgreSQL", server: true }] });
    if (d.ok && d.code && d.percentOff) {
      setApplied({ code: d.code, percentOff: d.percentOff });
      saveWelcome({ applied: d.code });
    } else {
      setApplied(null);
      saveWelcome({ applied: null });
      if (!quiet) setError(d.reason ?? "That code isn't valid.");
    }
  }

  useEffect(() => {
    const w = loadWelcome();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (w.applied) void apply(w.applied, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function remove() {
    setApplied(null);
    saveWelcome({ applied: null });
  }
  return { applied, error, apply, remove };
}

export function DiscountBox({ d }: { d: ReturnType<typeof useDiscount> }) {
  const [v, setV] = useState("");
  const [offer, setOffer] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOffer(loadWelcome().code ?? null);
  }, []);
  if (d.applied) {
    return (
      <div className="disc-box">
        <span>Code {d.applied.code} applied</span>
        <button className="link" type="button" onClick={d.remove}>Remove</button>
      </div>
    );
  }
  return (
    <>
      <form className="disc-box" onSubmit={(e) => { e.preventDefault(); void d.apply(v); }}>
        <label className="sr-only" htmlFor="disc">Discount code</label>
        <input id="disc" value={v} onChange={(e) => setV(e.target.value)} placeholder="Discount code" autoComplete="off" aria-describedby="discMsg" />
        <button className="btn ghost" type="submit">Apply</button>
        <span className="msg" id="discMsg" role="alert">{d.error}</span>
      </form>
      {offer && (
        <p className="note">You have a welcome code. <button className="link" type="button" onClick={() => void d.apply(offer)}>Use {offer}</button></p>
      )}
    </>
  );
}

export function Summary({ t, code, children }: { t: Totals; code?: string | null; children?: React.ReactNode }) {
  return (
    <div className="summary">
      <div className="r"><span>Subtotal</span><span>{money(t.subtotal)}</span></div>
      {t.discount > 0 && <div className="r disc"><span>Welcome 10%{code ? ` (${code})` : ""}</span><span>−{money(t.discount)}</span></div>}
      <div className="r"><span>Delivery</span><span>{t.delivery ? money(t.delivery) : "Free"}</span></div>
      {t.net > 0 && t.net < FREE_DELIVERY_FROM && <div className="note">Spend {money(FREE_DELIVERY_FROM - t.net)} more for free standard delivery</div>}
      <div className="r total"><span>Total</span><span>{money(t.total)}</span></div>
      <div className="note">Includes VAT of {money(t.vat)}</div>
      {children}
    </div>
  );
}
