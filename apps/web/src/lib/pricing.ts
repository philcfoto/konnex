import type { Shipping, Totals } from "./types";

// Delivery rules match the seed data and db/checks.sql: standard is free when
// the discounted subtotal reaches £50, otherwise £4.95; next day is £7.95.
export const FREE_DELIVERY_FROM = 5000;
export const STANDARD_DELIVERY = 495;
export const NEXT_DAY_DELIVERY = 795;
export const VAT_RATE_BP = 2000;

export function deliveryFor(net: number, shipping: Shipping): number {
  if (net <= 0) return 0;
  if (shipping === "next_day") return NEXT_DAY_DELIVERY;
  return net >= FREE_DELIVERY_FROM ? 0 : STANDARD_DELIVERY;
}

/** VAT contained in a VAT-inclusive amount. */
export function vatIncluded(amount: number, rateBp = VAT_RATE_BP): number {
  return Math.round((amount * rateBp) / (10000 + rateBp));
}

export function computeTotals(
  lines: { price: number; qty: number }[],
  percentOff: number,
  shipping: Shipping = "standard",
): Totals {
  const subtotal = lines.reduce((n, l) => n + l.price * l.qty, 0);
  const discount = percentOff > 0 ? Math.round((subtotal * percentOff) / 100) : 0;
  const net = subtotal - discount;
  const delivery = deliveryFor(net, shipping);
  const total = net + delivery;
  return { subtotal, discount, net, delivery, total, vat: vatIncluded(total) };
}

const CODE_RE = /^KONNEX10-[A-HJ-NP-Z2-9]{4}$/;
export function normaliseCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}
export function looksLikeWelcomeCode(code: string): boolean {
  return CODE_RE.test(code);
}

export function isValidEmail(v: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) && v.length <= 254;
}
export function toE164(v: string): string | null {
  const d = v.replace(/[\s()-]/g, "");
  if (!/^(\+447|07)\d{9}$/.test(d)) return null;
  return d.startsWith("+44") ? d : "+44" + d.slice(1);
}
export function normalisePostcode(v: string): string | null {
  const s = v.toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(s)) return null;
  return s.slice(0, -3) + " " + s.slice(-3);
}
