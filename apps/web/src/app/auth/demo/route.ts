import { devSubject, isDevAdmin, issueDevToken } from "@konnex/commerce/dev-auth";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { cognito, safeNext } from "@/lib/auth";
import { ID_TOKEN_COOKIE } from "@/lib/session";

/**
 * Local demo sign-in, only while Cognito isn't configured. Treats the email
 * as verified, which is fine for a local token the deployed API (Cognito
 * JWT authoriser) would reject anyway.
 */
export async function POST(req: Request) {
  if (cognito()) return NextResponse.redirect(new URL("/auth/login", req.url), 303);
  const form = await req.formData();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const next = safeNext(String(form.get("next") ?? ""));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) {
    return NextResponse.redirect(new URL(`/account/sign-in?error=email&next=${encodeURIComponent(next)}`, req.url), 303);
  }
  // Stands in for adding the user to the Cognito "admin" group by hand.
  const groups = isDevAdmin(email) ? { "cognito:groups": ["admin"] } : {};
  const token = issueDevToken({ sub: devSubject(email), email, email_verified: true, ...groups });
  (await cookies()).set(ID_TOKEN_COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 3600 });
  return NextResponse.redirect(new URL(next, req.url), 303);
}
