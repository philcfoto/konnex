import { NextResponse } from "next/server";
import { api } from "@/lib/api";
import { TAGS, tagStatus } from "@/lib/tags";

/** Health and integration modes, for the deploy check and the architect view. */
export async function GET() {
  const [data, integrations] = await Promise.all([
    api<{ ok: boolean; runtime: string; version: string; db: { products: number; migration: string } }>("/health"),
    api<Record<string, string>>("/health/integrations"),
  ]);
  return NextResponse.json(
    {
      ok: data.ok,
      version: process.env.NEXT_PUBLIC_VERSION ?? "local",
      api: { runtime: data.runtime, version: data.version, url: process.env.KONNEX_API_URL ?? "http://localhost:4000" },
      db: data.db,
      integrations: { ...integrations, gtm: TAGS.gtm_id || "dataLayer only" },
      tags: tagStatus(),
      auth: process.env.COGNITO_DOMAIN ? "cognito" : "demo sign-in",
    },
    { headers: { "cache-control": "no-store" } },
  );
}
