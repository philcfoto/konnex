import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { callbackUrl, cognito, OAUTH_COOKIE, pkce, safeNext } from "@/lib/auth";

/** Starts sign-in: Cognito's hosted page, or the local demo sign-in. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = safeNext(url.searchParams.get("next"));
  const c = cognito();
  if (!c) return NextResponse.redirect(new URL(`/account/sign-in?next=${encodeURIComponent(next)}`, url));
  const { verifier, challenge, state } = pkce();
  (await cookies()).set(OAUTH_COOKIE, JSON.stringify({ verifier, state, next }), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/auth", maxAge: 600,
  });
  const authorize = new URL(`${c.domain}/oauth2/authorize`);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: c.clientId,
    redirect_uri: callbackUrl(),
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return NextResponse.redirect(authorize);
}
