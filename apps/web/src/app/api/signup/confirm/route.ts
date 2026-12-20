import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { bad, body } from "@/lib/http";
import { klaviyoEnabled } from "@/lib/integrations";
import { confirmEmail } from "@/lib/signup";

const Input = z.object({ ref: z.string().uuid() });

function secretOk(header: string | null): boolean {
  const want = process.env.KLAVIYO_WEBHOOK_SECRET;
  if (!want || !header) return false;
  const a = Buffer.from(header), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Email double opt-in confirmed. Stub mode: the demo inbox in the pop-up
 * calls this. Klaviyo mode: only Klaviyo's webhook may, with the shared secret.
 */
export async function POST(req: Request) {
  if (klaviyoEnabled() && !secretOk(req.headers.get("x-konnex-webhook-secret"))) return bad("Forbidden", 403);
  const input = await body(req, Input);
  if (!input) return bad("Invalid request");
  const r = await confirmEmail(input.ref);
  return NextResponse.json(r, { status: r.status === "error" ? 404 : 200 });
}
