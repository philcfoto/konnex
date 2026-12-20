import "server-only";

// What the browser holds, all in httpOnly cookies the storefront sets:
// the basket id, this browser's unpaid checkout attempt, the orders it
// placed (number and token, so it may view them) and, once signed in, the
// Cognito ID token.
export const BASKET_COOKIE = "kx_basket";
export const PENDING_COOKIE = "kx_pending";
export const ORDERS_COOKIE = "kx_orders";
export const ID_TOKEN_COOKIE = "kx_id";

export type OrderRef = { orderNumber: string; orderToken: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validRef(ref: string | undefined | null): ref is string {
  return !!ref && UUID_RE.test(ref);
}

export function parseRef(v: string | undefined): OrderRef | null {
  const [orderNumber, orderToken] = (v ?? "").split(":");
  return /^KX-\d{6,}$/.test(orderNumber ?? "") && validRef(orderToken) ? { orderNumber, orderToken } : null;
}

export const formatRef = (r: OrderRef) => `${r.orderNumber}:${r.orderToken}`;

export function parseOrders(v: string | undefined): OrderRef[] {
  return (v ?? "").split(",").map((s) => parseRef(s)).filter((r): r is OrderRef => !!r);
}

/** Adds an order to the cookie value, keeping the last ten. */
export function addOrder(v: string | undefined, r: OrderRef): string {
  const rest = parseOrders(v).filter((o) => o.orderNumber !== r.orderNumber);
  return [...rest, r].slice(-10).map(formatRef).join(",");
}
