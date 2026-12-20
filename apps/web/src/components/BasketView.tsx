"use client";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { itemFromLine, track } from "@/lib/analytics";
import { productArt } from "@/lib/art";
import { money, pounds } from "@/lib/money";
import { computeTotals } from "@/lib/pricing";
import { useBasket } from "./Providers";
import { DiscountBox, Summary, useDiscount } from "./Summary";

export function BasketView() {
  const { lines, ready, count, setQty } = useBasket();
  const d = useDiscount();
  const t = computeTotals(lines, d.applied?.percentOff ?? 0);
  const sent = useRef(false);

  useEffect(() => {
    if (!ready || sent.current) return;
    sent.current = true;
    track("view_cart", { currency: "GBP", value: pounds(t.net), items: lines.map((l) => itemFromLine(l)) }, `${count} items`);
  }, [ready, lines, count, t.net]);

  if (!ready) return <h1 className="page-title">Your basket</h1>;
  if (!lines.length) {
    return (
      <>
        <h1 className="page-title">Your basket</h1>
        <div className="empty"><p>Your basket is empty.</p><Link className="btn" href="/shop">Start shopping</Link></div>
      </>
    );
  }
  return (
    <>
      <h1 className="page-title">Your basket ({count})</h1>
      <div className="basket-wrap">
        <div>
          {lines.map((l) => (
            <div className="line" key={l.sku}>
              <Link className="art" href={`/p/${l.slug}?colour=${encodeURIComponent(l.colour)}`} aria-label={l.name}
                dangerouslySetInnerHTML={{ __html: productArt(l.shape, l.hex) }} />
              <div>
                <h3>{l.name}</h3>
                <div className="opts-txt">{l.colour} · {l.size} · {l.sku}</div>
                {l.available < l.qty && <div className="stockmsg out">Only {l.available} left: reduce the quantity to check out</div>}
                <div className="row">
                  <div className="qty">
                    <button type="button" aria-label={`Decrease quantity of ${l.name}`} onClick={() => setQty(l, l.qty - 1)}>−</button>
                    <span aria-live="polite">{l.qty}</span>
                    <button type="button" aria-label={`Increase quantity of ${l.name}`} disabled={l.qty >= l.available} onClick={() => setQty(l, l.qty + 1)}>+</button>
                  </div>
                  <strong>{money(l.price * l.qty)}</strong>
                </div>
                <button className="link" type="button" style={{ marginTop: 6 }} onClick={() => setQty(l, 0)}>Remove</button>
              </div>
            </div>
          ))}
        </div>
        <Summary t={t} code={d.applied?.code}>
          <DiscountBox d={d} />
          <Link className="btn block accent" href="/checkout" style={{ marginTop: 12 }}>Checkout securely</Link>
          <p className="note">Apple Pay and Google Pay appear in the payment step when Stripe is connected.</p>
        </Summary>
      </div>
    </>
  );
}
