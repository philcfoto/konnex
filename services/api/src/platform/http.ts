import type { z } from "zod";
import { ApiError } from "./errors";

/** Claims from a verified Cognito ID token (or a local dev token). */
export type Claims = { sub: string; email?: string; email_verified?: boolean | string; given_name?: string; "cognito:groups"?: string | string[] };

/** A request as both API Gateway (HTTP API, payload v2) and the local server see it. */
export type ApiRequest = {
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  /** Lower-cased header names. */
  headers: Record<string, string | undefined>;
  /** Raw body text; Stripe signatures are computed over the exact bytes. */
  body: string | null;
  claims: Claims | null;
};

export type ApiResponse = { status: number; body?: unknown; headers?: Record<string, string> };

export type Route = {
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** Path with {name} placeholders, as in API Gateway. */
  path: string;
  /** Requires a verified Cognito token (the JWT authoriser in AWS). */
  auth?: boolean;
  /** Also requires membership of the Cognito "admin" group (implies auth). */
  admin?: boolean;
  handler: (req: ApiRequest) => Promise<ApiResponse>;
};

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): ApiResponse => ({
  status,
  body,
  headers: { "cache-control": "no-store", ...headers },
});

export function parseBody<T extends z.ZodType>(req: ApiRequest, schema: T, message = "Invalid request"): z.infer<T> {
  let raw: unknown;
  try {
    raw = req.body ? JSON.parse(req.body) : {};
  } catch {
    throw new ApiError(400, message);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ApiError(400, message);
  return parsed.data;
}

function compile(path: string): { re: RegExp; names: string[] } {
  const names: string[] = [];
  const re = new RegExp(
    "^" + path.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{(\w+)\}/g, (_, n: string) => (names.push(n), "([^/]+)")) + "$",
  );
  return { re, names };
}

export const ADMIN_GROUP = "admin";

/**
 * The Cognito groups in a token's claims. A Cognito token carries an array;
 * API Gateway's JWT authoriser hands array claims to the function flattened
 * into one string, "[admin ops]", so accept that form too.
 */
export function groupsOf(claims: Claims | null): string[] {
  const g = claims?.["cognito:groups"];
  if (Array.isArray(g)) return g.map(String);
  if (typeof g !== "string") return [];
  return g.replace(/^\[|\]$/g, "").split(/[\s,]+/).filter(Boolean);
}

/** Matches a request to a route and turns errors into JSON responses. */
export function router(routes: Route[]) {
  const compiled = routes.map((r) => ({ ...r, ...compile(r.path) }));
  return async (req: ApiRequest): Promise<ApiResponse> => {
    let pathMatched = false;
    for (const r of compiled) {
      const m = r.re.exec(req.path);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      if ((r.auth || r.admin) && !req.claims?.sub) return json({ error: "Sign in required" }, 401);
      if (r.admin && !groupsOf(req.claims).includes(ADMIN_GROUP)) return json({ error: "Admin access required" }, 403);
      const params: Record<string, string> = {};
      r.names.forEach((n, i) => (params[n] = decodeURIComponent(m[i + 1])));
      try {
        return await r.handler({ ...req, params });
      } catch (e) {
        if (e instanceof ApiError) return json({ error: e.message, ...e.extra }, e.status);
        console.error(JSON.stringify({ level: "ERROR", msg: "unhandled", route: `${r.method} ${r.path}`, err: String((e as Error)?.stack ?? e) }));
        return json({ error: "Something went wrong" }, 500);
      }
    }
    return json({ error: pathMatched ? "Method not allowed" : "Not found" }, pathMatched ? 405 : 404);
  };
}

/** The routes a router serves, for the CDK stack and the tests. */
export const routeKeys = (routes: Route[]) => routes.map((r) => `${r.method} ${r.path}`);
