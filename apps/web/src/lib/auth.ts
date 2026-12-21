import "server-only";
import { createHash, randomBytes } from "node:crypto";

// Shopper sign-in. With Cognito configured (COGNITO_DOMAIN and
// COGNITO_CLIENT_ID from the stack outputs) the storefront uses Cognito's
// hosted sign-in with the authorisation-code flow and PKCE, and keeps the ID
// token in an httpOnly cookie; API Gateway verifies it. Without Cognito a
// clearly labelled demo sign-in issues a local token only the local API
// accepts.
export const OAUTH_COOKIE = "kx_oauth";

export function cognito(): { domain: string; clientId: string } | null {
  // Trimmed: a value pasted into the Amplify console can carry a stray space.
  const domain = process.env.COGNITO_DOMAIN?.trim().replace(/\/$/, "");
  const clientId = process.env.COGNITO_CLIENT_ID?.trim();
  return domain && clientId ? { domain, clientId } : null;
}

export const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").trim().replace(/\/$/, "");
export const callbackUrl = () => `${siteUrl()}/auth/callback`;

export function pkce(): { verifier: string; challenge: string; state: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge, state: randomBytes(16).toString("base64url") };
}

/** Only same-site paths, so the sign-in round trip can't redirect elsewhere. */
export function safeNext(v: string | null | undefined): string {
  return v && v.startsWith("/") && !v.startsWith("//") ? v : "/account";
}

/** The ID token's claims, for display only (the API verifies it). */
export function peekClaims(token: string): { email?: string; given_name?: string; exp?: number; "cognito:groups"?: string[] } | null {
  try {
    const part = token.split(".")[1];
    return JSON.parse(Buffer.from(part, "base64url").toString());
  } catch {
    return null;
  }
}
