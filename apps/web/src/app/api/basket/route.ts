import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { api, ApiError } from "@/lib/api";
import { BASKET_COOKIE, readBasket } from "@/lib/basket";
import { bad, body, cookieOpts } from "@/lib/http";
import type { BasketLine } from "@/lib/types";

// The basket lives in PostgreSQL behind the API; the browser only holds its
// id in an httpOnly cookie. Never cached: it is personal.
export async function GET() {
  const ref = (await cookies()).get(BASKET_COOKIE)?.value;
  return NextResponse.json({ lines: await readBasket(ref) }, { headers: { "cache-control": "no-store" } });
}

const Line = z.object({
  sku: z.string().regex(/^KX\d{4}-\d{2}$/),
  qty: z.number().int().min(0).max(20),
  mode: z.enum(["add", "set"]).default("add"),
});

export async function POST(req: Request) {
  const input = await body(req, Line);
  if (!input) return bad("Invalid basket line");
  const jar = await cookies();
  const current = jar.get(BASKET_COOKIE)?.value;
  try {
    const r = await api<{ basketRef: string | null; lines: BasketLine[] }>("/basket/lines", {
      body: { ...input, basketRef: current && /^[0-9a-f-]{36}$/i.test(current) ? current : null },
    });
    if (r.basketRef) jar.set(BASKET_COOKIE, r.basketRef, cookieOpts(30));
    return NextResponse.json({ lines: r.lines });
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) return NextResponse.json({ error: e.body.error, lines: e.body.lines ?? [] }, { status: 409 });
    throw e;
  }
}
