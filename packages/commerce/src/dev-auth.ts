import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// Local stand-in for Cognito, shared by the storefront (which issues the
// token from its demo sign-in page) and the API's local server (which
// checks it). In AWS the HTTP API's JWT authoriser accepts only real
// Cognito ID tokens, so a dev token is worthless there.
export type DevClaims = { sub: string; email?: string; email_verified?: boolean | string; given_name?: string; "cognito:groups"?: string[] };

const secret = () => process.env.KONNEX_DEV_AUTH_SECRET ?? "konnex-local-dev-only";
const sign = (body: string) => createHmac("sha256", secret()).update(body).digest("base64url");

export function issueDevToken(claims: DevClaims, ttlSeconds = 3600): string {
  const body = Buffer.from(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString("base64url");
  return `dev.${body}.${sign(body)}`;
}

export function verifyDevToken(token: string | undefined): DevClaims | null {
  if (!token?.startsWith("dev.")) return null;
  const [, body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as DevClaims & { exp: number };
  if (!claims.sub || claims.exp < Date.now() / 1000) return null;
  return claims;
}

/** A stable, uuid-shaped subject per email, like a Cognito sub. */
export function devSubject(email: string): string {
  const h = createHash("sha256").update(email.toLowerCase()).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Emails the local demo sign-in puts in the "admin" group, standing in for
 * adding a user to the Cognito group by hand. KONNEX_DEV_ADMINS is a comma
 * list; the default is admin@konnex.local.
 */
export function isDevAdmin(email: string): boolean {
  const list = (process.env.KONNEX_DEV_ADMINS ?? "admin@konnex.local").split(",").map((e) => e.trim().toLowerCase());
  return list.includes(email.toLowerCase());
}
