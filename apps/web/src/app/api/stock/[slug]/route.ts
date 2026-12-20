import { NextResponse } from "next/server";
import { api } from "@/lib/api";

// Live stock for one product: the dynamic island on an otherwise cached
// product page. available_stock = on_hand - reserved across warehouses.
export async function GET(_req: Request, ctx: RouteContext<"/api/stock/[slug]">) {
  const { slug } = await ctx.params;
  const r = await api<{ stock: Record<string, number> }>(`/stock/${encodeURIComponent(slug)}`);
  return NextResponse.json(r, { headers: { "cache-control": "no-store" } });
}
