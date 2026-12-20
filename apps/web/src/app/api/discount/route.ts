import { NextResponse } from "next/server";
import { api, relayError } from "@/lib/api";
import { bad } from "@/lib/http";

/** Early check for the basket page; checkout validates again in its transaction. */
export async function POST(req: Request) {
  try {
    return NextResponse.json(await api("/discount/check", { raw: await req.text() }));
  } catch (e) {
    if (e instanceof SyntaxError) return bad("Invalid request");
    return relayError(e);
  }
}
