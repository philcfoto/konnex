import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { PurchaseTracker } from "@/components/PurchaseTracker";
import { productArt } from "@/lib/art";
import { money, pounds } from "@/lib/money";
import { getOrder } from "@/lib/orders";
import { ORDERS_COOKIE, parseOrders } from "@/lib/session";

export const metadata: Metadata = { title: "Order confirmed" };

const SHAPES: Record<string, string> = {
  "waterproof-jackets": "jacket", "insulated-jackets": "puffer", fleeces: "fleece", "walking-boots": "boot",
  "trail-shoes": "shoe", tents: "tent", "sleeping-bags": "bag", backpacks: "backpack", "camp-kitchen": "stove",
  "head-torches": "torch", snow: "goggles",
};

async function Order({ params }: PageProps<"/order/[number]">) {
  const { number } = await params;
  // Order numbers are sequential, so only the browser that placed an order may view it.
  const ref = parseOrders((await cookies()).get(ORDERS_COOKIE)?.value).find((r) => r.orderNumber === number);
  const o = ref ? await getOrder(ref) : null;
  if (!o) {
    return (
      <div className="empty">
        <h1 className="page-title">Order not found</h1>
        <p>We can only show orders placed in this browser. <Link href="/account">Sign in</Link> to see every order on your account.</p>
        <Link className="btn" href="/shop">Keep shopping</Link>
      </div>
    );
  }
  const paid = o.status !== "pending_payment";
  return (
    <div className="confirm">
      {paid && (
        <PurchaseTracker
          payload={{
            transaction_id: o.orderNumber, value: pounds(o.total), tax: pounds(o.vat), shipping: pounds(o.delivery),
            coupon: o.code ?? undefined,
            items: o.lines.map((l) => ({ item_id: l.sku, item_name: l.name, item_variant: `${l.colour} / ${l.size}`, price: pounds(l.unit), quantity: l.qty })),
          }}
        />
      )}
      <div className="tick"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg></div>
      <h1 className="page-title" style={{ textAlign: "center" }}>{paid ? "Thank you, your order is confirmed" : "Payment processing"}</h1>
      <p style={{ textAlign: "center" }}>Order <strong>{o.orderNumber}</strong>. {paid ? `A confirmation email goes to ${o.email} (demo: only verified addresses receive it).` : "We'll confirm as soon as Stripe does."}</p>
      <div className="basket-wrap" style={{ textAlign: "left" }}>
        <div>
          {o.lines.map((l) => (
            <div className="line" key={l.sku}>
              <Link className="art" href={`/p/${l.slug}`} aria-label={l.name} dangerouslySetInnerHTML={{ __html: productArt(SHAPES[l.category] ?? "jacket", l.hex) }} />
              <div>
                <h3>{l.name}</h3>
                <div className="opts-txt">{l.colour} · {l.size} · {l.sku} · Qty {l.qty}</div>
                <div className="row"><span /><strong>{money(l.total)}</strong></div>
              </div>
            </div>
          ))}
          <p className="note">
            Delivering to {o.shipTo.name}, {o.shipTo.line1}, {o.shipTo.town} {o.shipTo.postcode} ({o.shipTo.service === "next_day" ? "next day" : "standard"}).
          </p>
        </div>
        <div className="summary">
          <div className="r"><span>Subtotal</span><span>{money(o.subtotal)}</span></div>
          {o.discount > 0 && <div className="r disc"><span>Welcome 10% ({o.code})</span><span>−{money(o.discount)}</span></div>}
          <div className="r"><span>Delivery</span><span>{o.delivery ? money(o.delivery) : "Free"}</span></div>
          <div className="r total"><span>Total</span><span>{money(o.total)}</span></div>
          <div className="note">Includes VAT of {money(o.vat)}</div>
          <h3 style={{ fontSize: 15, margin: "14px 0 6px" }}>What happened behind the scenes</h3>
          <ul className="note" style={{ paddingLeft: 18, margin: 0 }}>
            <li>Order and lines saved in PostgreSQL; stock reserved, then moved to the ledger as a sale</li>
            <li>Payment confirmed by Stripe (webhook or PaymentIntent lookup), never by the browser</li>
            <li>order.paid written to the event outbox in the same transaction, then relayed to the DynamoDB event table</li>
            <li>The notify function, outside the VPC, picked it up from the stream and sent the confirmation email (SES, or logged in stub mode)</li>
            {o.code && <li>{o.code} redeemed: single use, first order only</li>}
          </ul>
          <Link className="btn block" href="/shop" style={{ marginTop: 14 }}>Keep shopping</Link>
        </div>
      </div>
    </div>
  );
}

export default function OrderPage(props: PageProps<"/order/[number]">) {
  return (
    <>
      <ArchInfo
        route="/order/[number]"
        mode="dynamic"
        data="GET /orders/{number} on the Konnex API, with the order token from this browser's cookie"
        cache="Never cached: personal data"
        why="The confirmation page reads the order back from the database, so what the shopper sees is what was committed. The GA4 purchase event fires once, with transaction_id for de-duplication."
      />
      <Suspense fallback={<h1 className="page-title">Loading your order…</h1>}>
        <Order {...props} />
      </Suspense>
    </>
  );
}
