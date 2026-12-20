import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { klaviyoEnabled, twilioVerifyEnabled } from "@/lib/integrations";
import { paymentMode } from "@/lib/stripe";

/** Health and integration modes, for the deploy check and the architect view. */
export async function GET() {
  const [db] = await query<{ products: number; migration: string }>(
    `SELECT (SELECT count(*)::int FROM product WHERE status = 'live') AS products,
            (SELECT max(version) FROM schema_migration) AS migration`);
  return NextResponse.json(
    {
      ok: true,
      version: process.env.NEXT_PUBLIC_VERSION ?? "local",
      db,
      integrations: {
        payments: paymentMode(),
        klaviyo: klaviyoEnabled() ? "live" : "stub",
        twilio: twilioVerifyEnabled() ? "live" : "stub",
        gtm: process.env.NEXT_PUBLIC_GTM_ID ? "on" : "dataLayer only",
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
