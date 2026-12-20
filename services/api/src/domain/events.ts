import { query } from "../platform/db";

export type ProductEventInput = {
  event: "view_item_list" | "select_item" | "view_item" | "add_to_cart" | "remove_from_cart" | "begin_checkout";
  sessionId: string;
  listName?: string | null;
  skus: string[];
  device?: "mobile" | "tablet" | "desktop";
  utmSource?: string | null;
};

/**
 * First-party copy of the GA4 events into product_event (ADR 0007), sent
 * only after analytics consent. Purchases are written when the payment is
 * confirmed, never from the browser.
 */
export async function recordProductEvent(e: ProductEventInput): Promise<void> {
  if (!e.skus.length) return;
  await query(
    `INSERT INTO product_event (occurred_at, event_name, session_id, product_id, variant_id, channel, device, utm_source, list_name)
     SELECT now(), $1, $2, v.product_id, CASE WHEN $1 IN ('view_item_list', 'select_item') THEN NULL ELSE v.id END,
            'web', $3, $4, $5
       FROM variant v WHERE v.sku = ANY($6::text[])`,
    [e.event, e.sessionId, e.device ?? null, e.utmSource ?? null, e.listName ?? null, e.skus],
  );
}
