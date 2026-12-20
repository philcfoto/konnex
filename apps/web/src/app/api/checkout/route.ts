import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { BASKET_COOKIE, validRef } from "@/lib/basket";
import { bad, body, cookieOpts } from "@/lib/http";
import { CheckoutError, createPendingOrder, PENDING_COOKIE } from "@/lib/orders";
import { normalisePostcode, toE164 } from "@/lib/pricing";
import { paymentMode, stripe } from "@/lib/stripe";


const Input = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(20).optional().default(""),
  line1: z.string().trim().min(2).max(120),
  line2: z.string().trim().max(120).optional().default(""),
  town: z.string().trim().min(2).max(80),
  postcode: z.string().trim().max(10),
  shipping: z.enum(["standard", "next_day"]),
  code: z.string().trim().max(40).optional().nullable(),
  marketingEmail: z.boolean().default(false),
  marketingSms: z.boolean().default(false),
  sessionId: z.string().uuid().optional().nullable(),
  utm: z.object({ source: z.string().max(60).optional(), medium: z.string().max(60).optional(), campaign: z.string().max(80).optional() }).default({}),
});

/**
 * Creates the order (pending_payment, stock reserved) and, with Stripe
 * keys, a PaymentIntent whose client secret the Payment Element uses. Card
 * details go from the browser straight to Stripe (PCI SAQ A).
 */
export async function POST(req: Request) {
  const input = await body(req, Input);
  if (!input) return bad("Check the highlighted fields.");
  const postcode = normalisePostcode(input.postcode);
  if (!postcode) return bad("Enter a full UK postcode.", 400, { field: "postcode" });
  const phone = input.phone ? toE164(input.phone) : null;
  if (input.phone && !phone) return bad("Enter a UK mobile number, like 07700 900123.", 400, { field: "phone" });

  const jar = await cookies();
  const basketRef = jar.get(BASKET_COOKIE)?.value;
  if (!validRef(basketRef)) return bad("Your basket is empty.");
  const [firstName, ...rest] = input.name.split(/\s+/);

  const mode = paymentMode();
  try {
    const order = await createPendingOrder(
      {
        basketRef, email: input.email, firstName, lastName: rest.join(" ") || "-", phone,
        line1: input.line1, line2: input.line2 || null, town: input.town, postcode, shipping: input.shipping,
        code: input.code || null, marketingEmail: input.marketingEmail, marketingSms: input.marketingSms,
        sessionId: input.sessionId ?? null, utm: input.utm,
      },
      jar.get(PENDING_COOKIE)?.value ?? null,
    );
    jar.set(PENDING_COOKIE, order.orderNumber, cookieOpts(1));

    let clientSecret: string | null = null;
    if (mode === "stripe") {
      const pi = await stripe().paymentIntents.create(
        {
          amount: order.totals.total,
          currency: "gbp",
          automatic_payment_methods: { enabled: true },
          receipt_email: undefined, // receipts come from SES in phase 3, not Stripe
          metadata: {
            order_number: order.orderNumber,
            basket_ref: basketRef,
            customer_ref: order.customerRef,
            session_id: input.sessionId ?? "",
          },
        },
        { idempotencyKey: `order-${order.orderNumber}` },
      );
      clientSecret = pi.client_secret;
    }
    return NextResponse.json({ mode, orderNumber: order.orderNumber, totals: order.totals, code: order.code, clientSecret });
  } catch (e) {
    if (e instanceof CheckoutError) return bad(e.message, 409, { field: e.field });
    throw e;
  }
}
