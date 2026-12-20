import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { callbackUrl, cognito, OAUTH_COOKIE } from "@/lib/auth";
import { ID_TOKEN_COOKIE } from "@/lib/session";

/** Cognito sends the shopper back here with a code; swap it for tokens (PKCE). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const jar = await cookies();
  const c = cognito();
  let saved: { verifier: string; state: string; next: string } | null = null;
  try {
    saved = JSON.parse(jar.get(OAUTH_COOKIE)?.value ?? "null");
  } catch {}
  jar.delete({ name: OAUTH_COOKIE, path: "/auth" });
  const code = url.searchParams.get("code");
  if (!c || !saved || !code || url.searchParams.get("state") !== saved.state) {
    return NextResponse.redirect(new URL("/account?error=signin", url));
  }
  const res = await fetch(`${c.domain}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: c.clientId,
      code,
      redirect_uri: callbackUrl(),
      code_verifier: saved.verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return NextResponse.redirect(new URL("/account?error=signin", url));
  const tokens = (await res.json()) as { id_token: string; expires_in: number };
  jar.set(ID_TOKEN_COOKIE, tokens.id_token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: tokens.expires_in ?? 3600,
  });
  return NextResponse.redirect(new URL(saved.next, url));
}
