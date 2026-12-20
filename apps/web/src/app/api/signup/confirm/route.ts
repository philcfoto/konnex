import { NextResponse } from "next/server";
import { api, relayError } from "@/lib/api";
import { bad } from "@/lib/http";

// Email double opt-in confirmed (stub mode: the demo inbox in the pop-up).
// With Klaviyo, its webhook calls the API directly with the shared secret.
export async function POST(req: Request) {
  try {
    return NextResponse.json(await api("/signup/confirm", { raw: await req.text() }));
  } catch (e) {
    if (e instanceof SyntaxError) return bad("Invalid request");
    return relayError(e);
  }
}
