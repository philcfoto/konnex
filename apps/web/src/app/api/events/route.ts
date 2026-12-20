import { NextResponse } from "next/server";
import { api } from "@/lib/api";

/**
 * First-party copy of the GA4 events (ADR 0007), sent only after analytics
 * consent; the API validates and writes them to product_event.
 */
export async function POST(req: Request) {
  await api("/events", { raw: await req.text() }).catch((e) => console.error("event not recorded", e));
  return new NextResponse(null, { status: 204 });
}
