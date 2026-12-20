import { NextResponse } from "next/server";
import { api, relayError } from "@/lib/api";
import { bad } from "@/lib/http";

// Welcome-offer sign-up, handled by the API's edge function (Klaviyo for
// email, Twilio Verify for SMS; stubs until keys exist).
export async function POST(req: Request) {
  try {
    return NextResponse.json(await api("/signup/verify", { raw: await req.text() }));
  } catch (e) {
    if (e instanceof SyntaxError) return bad("Invalid request");
    return relayError(e);
  }
}
