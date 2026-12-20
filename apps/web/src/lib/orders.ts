import "server-only";
import { api, ApiError } from "./api";
import type { OrderRef } from "./session";
import type { OrderView } from "./types";

export { ORDERS_COOKIE, PENDING_COOKIE } from "./session";
export type { OrderView };

/** One order, for the browser that placed it (it holds the order's token). */
export async function getOrder(ref: OrderRef): Promise<OrderView | null> {
  try {
    return await api<OrderView>(`/orders/${encodeURIComponent(ref.orderNumber)}`, { headers: { "x-order-token": ref.orderToken } });
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}
