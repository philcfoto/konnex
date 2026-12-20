import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { BASKET_COOKIE, BasketError, readBasket, setLine } from "@/lib/basket";
import { bad, body, cookieOpts } from "@/lib/http";

// The basket lives in PostgreSQL (basket, basket_line); the browser only
// holds its id in an httpOnly cookie. Never cached: it is personal.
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
  try {
    const ref = await setLine(jar.get(BASKET_COOKIE)?.value, input.sku, input.qty, input.mode);
    if (ref) jar.set(BASKET_COOKIE, ref, cookieOpts(30));
    return NextResponse.json({ lines: await readBasket(ref) });
  } catch (e) {
    if (e instanceof BasketError) {
      return bad(e.message, 409, { lines: await readBasket(jar.get(BASKET_COOKIE)?.value) });
    }
    throw e;
  }
}
