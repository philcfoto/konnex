import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { body } from "@/lib/http";

const Input = z.object({
  event: z.enum(["view_item_list", "select_item", "view_item", "add_to_cart", "remove_from_cart", "begin_checkout"]),
  sessionId: z.string().uuid(),
  listName: z.string().max(80).nullable().optional(),
  skus: z.array(z.string().regex(/^KX\d{4}-\d{2}$|^\d+$/)).max(20),
  device: z.enum(["mobile", "tablet", "desktop"]).optional(),
  utmSource: z.string().max(60).nullable().optional(),
});

/**
 * First-party copy of the GA4 events into product_event (ADR 0007), sent
 * only after analytics consent. Purchases are written server-side when the
 * payment is confirmed, never from the browser.
 */
export async function POST(req: Request) {
  const e = await body(req, Input);
  if (!e || !e.skus.length) return new NextResponse(null, { status: 204 });
  await query(
    `INSERT INTO product_event (occurred_at, event_name, session_id, product_id, variant_id, channel, device, utm_source, list_name)
     SELECT now(), $1, $2, v.product_id, CASE WHEN $1 IN ('view_item_list', 'select_item') THEN NULL ELSE v.id END,
            'web', $3, $4, $5
       FROM variant v WHERE v.sku = ANY($6::text[])`,
    [e.event, e.sessionId, e.device ?? null, e.utmSource ?? null, e.listName ?? null, e.skus],
  );
  return new NextResponse(null, { status: 204 });
}
