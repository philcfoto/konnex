import { timingSafeEqual } from "node:crypto";
import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { bad } from "@/lib/http";

/**
 * On-demand revalidation, called by the API's notify function after
 * order.paid (stock changed), with a shared secret. Keeps the cached
 * catalogue's in-stock flags fresh between the hourly refreshes.
 */
export async function POST(req: Request) {
  const want = process.env.REVALIDATE_SECRET ?? "";
  const got = req.headers.get("x-konnex-revalidate-secret") ?? "";
  const a = Buffer.from(got), b = Buffer.from(want);
  if (!want || a.length !== b.length || !timingSafeEqual(a, b)) return bad("Forbidden", 403);
  revalidateTag("catalogue", "max");
  return NextResponse.json({ revalidated: ["catalogue"] });
}
