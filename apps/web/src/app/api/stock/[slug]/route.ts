import { NextResponse } from "next/server";
import { query } from "@/lib/db";

// Live stock for one product: the dynamic island on an otherwise cached
// product page. available_stock = on_hand - reserved across warehouses.
export async function GET(_req: Request, ctx: RouteContext<"/api/stock/[slug]">) {
  const { slug } = await ctx.params;
  const rows = await query<{ sku: string; available: number }>(
    `SELECT v.sku, coalesce(s.available, 0) AS available
       FROM variant v JOIN product p ON p.id = v.product_id
       LEFT JOIN available_stock s ON s.variant_id = v.id
      WHERE p.slug = $1 AND v.status = 'live'`, [slug]);
  const stock = Object.fromEntries(rows.map((r) => [r.sku, r.available]));
  return NextResponse.json({ stock }, { headers: { "cache-control": "no-store" } });
}
