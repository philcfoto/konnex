import "server-only";
import { NextResponse } from "next/server";
import { whileBusy } from "./retry";

// The storefront's only way to its data (ADR 0008, ADR 0009). Locally this
// is the API's dev server (npm run api, port 4000); in AWS it is API
// Gateway, which Amplify can reach and RDS never needs to be reachable from.
const base = () => (process.env.KONNEX_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body.error ?? `Konnex API returned ${status}`));
  }
}

type Init = { method?: "GET" | "POST"; body?: unknown; headers?: Record<string, string>; token?: string; raw?: string };

export async function api<T>(path: string, init: Init = {}): Promise<T> {
  const method = init.method ?? (init.body !== undefined || init.raw !== undefined ? "POST" : "GET");
  const send = () => fetch(base() + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...init.headers,
    },
    body: init.raw ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
    signal: AbortSignal.timeout(20_000),
  });
  // Only reads are repeated: a write could have gone through.
  const res = method === "GET" ? await whileBusy(send) : await send();
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

/** Passes an API error through to the browser unchanged; rethrows anything else. */
export function relayError(e: unknown): NextResponse {
  if (e instanceof ApiError) return NextResponse.json(e.body, { status: e.status });
  throw e;
}
