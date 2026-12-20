import { NextResponse } from "next/server";
import { z } from "zod";
import { checkDiscount } from "@/lib/discount";
import { bad, body } from "@/lib/http";

const Input = z.object({ code: z.string().max(40), email: z.string().email().max(254).optional() });

/** Early check for the basket page; checkout validates again in its transaction. */
export async function POST(req: Request) {
  const input = await body(req, Input);
  if (!input) return bad("Invalid request");
  const r = await checkDiscount(input.code, input.email?.toLowerCase() ?? null);
  return NextResponse.json(r.ok ? { ok: true, code: r.code, percentOff: r.percentOff } : { ok: false, reason: r.reason });
}
