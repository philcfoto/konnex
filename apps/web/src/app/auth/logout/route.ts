import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { cognito, siteUrl } from "@/lib/auth";
import { ID_TOKEN_COOKIE } from "@/lib/session";

export async function GET(req: Request) {
  (await cookies()).delete(ID_TOKEN_COOKIE);
  const c = cognito();
  if (!c) return NextResponse.redirect(new URL("/", req.url));
  const out = new URL(`${c.domain}/logout`);
  out.search = new URLSearchParams({ client_id: c.clientId, logout_uri: `${siteUrl()}/` }).toString();
  return NextResponse.redirect(out);
}
