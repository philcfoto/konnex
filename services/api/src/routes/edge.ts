import { normalisePostcode, isValidEmail, toE164 } from "@konnex/commerce/pricing";
import type { CheckoutResult, IntegrationModes } from "@konnex/commerce/types";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { emailMode } from "../integrations/email";
import { unsubscribeRecord } from "../domain/crm-inbound";
import { klaviyoServerEnabled } from "../integrations/klaviyo";
import {
  klaviyoEnabled, klaviyoSubscribe, twilioCheckVerify, twilioMessagingEnabled, twilioSend, twilioSignatureValid,
  twilioStartVerify, twilioVerifyEnabled,
} from "../integrations/messaging";
import { salesforceEnabled } from "../integrations/salesforce";
import { paymentMode, SIMULATED_CARDS, stripe } from "../integrations/stripe";
import { eventsMode } from "../platform/config";
import type { DataPort } from "../platform/data-port";
import { ApiError, badRequest, conflict, notFound } from "../platform/errors";
import { eventBus } from "../platform/events";
import { json, parseBody, type Route } from "../platform/http";

const ORDER_NUMBER = /^KX-\d{6,}$/;
const OrderRef = z.object({ orderNumber: z.string().regex(ORDER_NUMBER), orderToken: z.string().uuid() });

const CheckoutInput = z.object({
  basketRef: z.string().uuid(),
  previous: OrderRef.nullish(),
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
  utm: z
    .object({ source: z.string().max(60).optional(), medium: z.string().max(60).optional(), campaign: z.string().max(80).optional() })
    .default({}),
});

const Simulate = OrderRef.extend({
  card: z.string().regex(/^\d{16}$/),
  threeDsPassed: z.boolean().optional(),
  sessionId: z.string().uuid().optional().nullable(),
  basketRef: z.string().uuid().nullish(),
});

const KlaviyoUnsubscribe = z.object({
  email: z.string().trim().toLowerCase().max(254).optional(),
  external_id: z.string().max(64).optional(),
  event: z.string().max(60).optional(),
}).refine((b) => b.email || b.external_id);

/** Twilio's standard opt-out keywords (Advanced Opt-Out sets OptOutType too). */
const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "REVOKE", "OPTOUT"]);

const SignupInput = z.discriminatedUnion("channel", [
  z.object({ channel: z.literal("email"), email: z.string().trim().toLowerCase().max(254), source: z.enum(["welcome_popup", "hero_form"]) }),
  z.object({ channel: z.literal("sms"), phone: z.string().trim().max(20), source: z.enum(["welcome_popup", "hero_form"]), smsConsent: z.literal(true) }),
]);

function secretOk(header: string | undefined, want: string | undefined): boolean {
  if (!want || !header) return false;
  const a = Buffer.from(header), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function integrationModes(): IntegrationModes {
  return {
    payments: paymentMode(),
    klaviyo: klaviyoEnabled() ? "live" : "stub",
    twilio: twilioVerifyEnabled() ? "live" : "stub",
    crm: salesforceEnabled() ? "salesforce" : "stub",
    marketingSync: klaviyoServerEnabled() ? "klaviyo" : "stub",
    email: emailMode(),
    events: eventsMode(),
  };
}

/**
 * Routes served by the edge function, outside the VPC: anything that has to
 * talk to Stripe, Klaviyo or Twilio. It never opens a database connection;
 * it asks the data worker through the DataPort instead.
 */
export function edgeRoutes(data: DataPort): Route[] {
  return [
    {
      method: "GET",
      path: "/health/integrations",
      handler: async () => json(integrationModes()),
    },
    {
      // Creates the order (pending_payment, stock reserved) and, with Stripe
      // keys, a PaymentIntent whose client secret the Payment Element uses.
      // Card details go from the browser straight to Stripe (PCI SAQ A).
      method: "POST",
      path: "/checkout",
      handler: async (req) => {
        const input = parseBody(req, CheckoutInput, "Check the highlighted fields.");
        const postcode = normalisePostcode(input.postcode);
        if (!postcode) throw badRequest("Enter a full UK postcode.", { field: "postcode" });
        const phone = input.phone ? toE164(input.phone) : null;
        if (input.phone && !phone) throw badRequest("Enter a UK mobile number, like 07700 900123.", { field: "phone" });
        const [firstName, ...rest] = input.name.split(/\s+/);
        const mode = paymentMode();
        const order = await data.createPendingOrder(
          {
            basketRef: input.basketRef, email: input.email, firstName, lastName: rest.join(" ") || "-", phone,
            line1: input.line1, line2: input.line2 || null, town: input.town, postcode, shipping: input.shipping,
            code: input.code || null, marketingEmail: input.marketingEmail, marketingSms: input.marketingSms,
            sessionId: input.sessionId ?? null, utm: input.utm,
          },
          input.previous ?? null,
        );
        let clientSecret: string | null = null;
        if (mode === "stripe") {
          const pi = await stripe().paymentIntents.create(
            {
              amount: order.totals.total,
              currency: "gbp",
              automatic_payment_methods: { enabled: true },
              metadata: {
                order_number: order.orderNumber,
                basket_ref: input.basketRef,
                customer_ref: order.customerRef,
                session_id: input.sessionId ?? "",
              },
            },
            { idempotencyKey: `order-${order.orderNumber}-${order.totals.total}` },
          );
          clientSecret = pi.client_secret;
        }
        const out: CheckoutResult = {
          mode, orderNumber: order.orderNumber, orderToken: order.orderToken, totals: order.totals, code: order.code, clientSecret,
        };
        return json(out);
      },
    },
    {
      // Only without Stripe keys: stands in for Stripe test mode with Stripe's
      // own test card numbers, and confirms the order the way the webhook would.
      method: "POST",
      path: "/checkout/simulate",
      handler: async (req) => {
        if (paymentMode() !== "simulated") throw badRequest("Stripe is configured; use the Payment Element.");
        const input = parseBody(req, Simulate, "Invalid payment details");
        const order = await data.orderForPayment(input);
        if (!order) throw notFound("Order not found");
        const outcome = SIMULATED_CARDS[input.card] ?? "ok";
        if (outcome === "decline") return json({ status: "declined", message: "Your card was declined (test card 4000 0000 0000 9995)." });
        if (outcome === "3ds" && input.threeDsPassed === undefined) return json({ status: "requires_action" });
        if (outcome === "3ds" && !input.threeDsPassed) return json({ status: "declined", message: "3D Secure authentication failed." });
        const result = await data.markPaid({
          orderNumber: input.orderNumber,
          providerRef: `pi_sim_${randomBytes(12).toString("hex")}`,
          amount: order.total,
          basketRef: input.basketRef ?? null,
          sessionId: input.sessionId ?? null,
        });
        if (result === "paid" || result === "already") return json({ status: "succeeded", orderNumber: input.orderNumber });
        throw conflict(`Could not confirm the order (${result}).`);
      },
    },
    {
      // After the Payment Element (and any 3D Secure step) the storefront asks
      // us to look the PaymentIntent up at Stripe. Trusting Stripe's record,
      // not the browser's redirect, means a forged query string can't mark an
      // order paid; the webhook confirms the same order independently.
      method: "POST",
      path: "/checkout/confirm",
      handler: async (req) => {
        if (paymentMode() !== "stripe") throw badRequest("Stripe is not configured.");
        const input = parseBody(req, OrderRef.extend({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9_]+$/) }));
        const order = await data.orderForPayment(input);
        if (!order) throw notFound("Order not found");
        const pi = await stripe().paymentIntents.retrieve(input.paymentIntentId);
        if (pi.metadata.order_number !== input.orderNumber) throw conflict("That payment belongs to another order.");
        if (pi.status === "processing") return json({ status: "processing", orderNumber: input.orderNumber });
        if (pi.status !== "succeeded" || pi.currency !== "gbp") return json({ status: "failed", orderNumber: input.orderNumber });
        const result = await data.markPaid({
          orderNumber: input.orderNumber,
          providerRef: pi.id,
          amount: pi.amount_received || pi.amount,
          basketRef: pi.metadata.basket_ref || null,
          sessionId: pi.metadata.session_id || null,
        });
        if (result === "mismatch") throw conflict("The amount paid doesn't match the order.");
        return json({ status: "succeeded", orderNumber: input.orderNumber });
      },
    },
    {
      // Stripe's webhook. The signature is checked here, outside the VPC; the
      // payment is then written to the event table as an inbound event, and
      // the data worker inside the VPC marks the order paid from the stream.
      method: "POST",
      path: "/webhooks/stripe",
      handler: async (req) => {
        if (paymentMode() !== "stripe" || !process.env.STRIPE_WEBHOOK_SECRET) throw notFound("Webhook not configured");
        const sig = req.headers["stripe-signature"];
        if (!sig || req.body === null) throw badRequest("Missing signature");
        let event;
        try {
          event = stripe().webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
        } catch {
          throw badRequest("Invalid signature");
        }
        if (event.type !== "payment_intent.succeeded") return json({ received: true });
        const pi = event.data.object;
        if (pi.currency !== "gbp" || !pi.metadata.order_number) return json({ received: true, result: "ignored" });
        const fresh = await eventBus().put({
          id: `stripe:${event.id}`,
          direction: "in",
          type: "payment.succeeded",
          aggregate: `order#${pi.metadata.order_number}`,
          payload: {
            order_number: pi.metadata.order_number,
            payment_ref: pi.id,
            amount: pi.amount_received || pi.amount,
            basket_ref: pi.metadata.basket_ref || null,
            session_id: pi.metadata.session_id || null,
          },
          createdAt: new Date(event.created * 1000).toISOString(),
        });
        return json({ received: true, result: fresh ? "queued" : "duplicate" });
      },
    },
    {
      // Welcome pop-up and hero sign-up: Klaviyo for email, Twilio Verify for
      // SMS (stubs until keys exist).
      method: "POST",
      path: "/signup",
      handler: async (req) => {
        const input = parseBody(req, SignupInput, "Check your details and tick the consent box.");
        try {
          if (input.channel === "email") {
            if (!isValidEmail(input.email)) throw badRequest("Enter a valid email address.");
            const provider = klaviyoEnabled() ? "klaviyo" : "stub";
            const r = await data.startEmailSignup(input.email, input.source, provider);
            if (r.status === "pending_email" && provider === "klaviyo") await klaviyoSubscribe(input.email, input.source);
            return json(r);
          }
          const phone = toE164(input.phone);
          if (!phone) throw badRequest("Enter a UK mobile number, like 07700 900123.");
          const provider = twilioVerifyEnabled() ? "twilio" : "stub";
          const r = await data.startSmsSignup(phone, input.source, provider);
          if (r.status === "pending_sms" && provider === "twilio") await twilioStartVerify(phone);
          return json(r);
        } catch (e) {
          if (e instanceof ApiError) throw e;
          console.error(JSON.stringify({ level: "ERROR", msg: "signup failed", err: String(e) }));
          throw new ApiError(502, "We couldn't sign you up just now. Please try again.");
        }
      },
    },
    {
      method: "POST",
      path: "/signup/verify",
      handler: async (req) => {
        const input = parseBody(req, z.object({ ref: z.string().uuid(), otp: z.string().regex(/^\d{4,10}$/) }), "Enter the 6-digit code.");
        try {
          const info = await data.smsSignupInfo(input.ref);
          if (!info) return json({ status: "error", message: "Sign-up not found." }, 400);
          let verdict: boolean | null = null;
          if (info.provider === "twilio" && info.status !== "confirmed" && info.attempts < 5) {
            verdict = await twilioCheckVerify(info.phone, input.otp);
          }
          const r = await data.verifySms(input.ref, input.otp, verdict);
          // Sent after the sign-up committed, so a Twilio outage never loses it.
          if (r.status === "active" && r.code && r.phone && twilioMessagingEnabled()) {
            await twilioSend(r.phone, `Konnex: your 10% code is ${r.code}. One use, first order, 30 days. Reply STOP to opt out.`)
              .catch((e) => console.error(JSON.stringify({ level: "ERROR", msg: "twilio send failed", err: String(e) })));
          }
          if (r.status === "active") return json({ status: "active", code: r.code, provider: r.provider, note: r.note });
          return json(r, 400);
        } catch (e) {
          if (e instanceof ApiError) throw e;
          console.error(JSON.stringify({ level: "ERROR", msg: "verify failed", err: String(e) }));
          throw new ApiError(502, "We couldn't check that code just now.");
        }
      },
    },
    {
      // Email double opt-in confirmed. Stub mode: the demo inbox in the
      // pop-up calls this. Klaviyo mode: only Klaviyo's webhook may, with the
      // shared secret.
      method: "POST",
      path: "/signup/confirm",
      handler: async (req) => {
        if (klaviyoEnabled() && !secretOk(req.headers["x-konnex-webhook-secret"], process.env.KLAVIYO_WEBHOOK_SECRET)) {
          throw new ApiError(403, "Forbidden");
        }
        const input = parseBody(req, z.object({ ref: z.string().uuid() }));
        const r = await data.confirmEmail(input.ref, klaviyoEnabled() ? "klaviyo" : "stub");
        return json(r, r.status === "error" ? 404 : 200);
      },
    },
    {
      // Klaviyo -> Konnex: a flow triggered by "Unsubscribed from Email
      // Marketing" calls this with a webhook action. PostgreSQL records the
      // withdrawal first, then the sync updates Salesforce (not Klaviyo: it
      // already knows).
      method: "POST",
      path: "/webhooks/klaviyo",
      handler: async (req) => {
        if (!secretOk(req.headers["x-konnex-webhook-secret"], process.env.KLAVIYO_WEBHOOK_SECRET)) throw new ApiError(403, "Forbidden");
        const b = parseBody(req, KlaviyoUnsubscribe, "Expected email or external_id");
        if (b.event && !/unsubscribe/i.test(b.event)) return json({ received: true, result: "ignored" });
        const minute = Math.floor(Date.now() / 60_000);
        const fresh = await eventBus().put(unsubscribeRecord({
          channel: "email", email: b.email, externalId: b.external_id, via: "klaviyo", key: `${req.body}|${minute}`,
        }));
        return json({ received: true, result: fresh ? "queued" : "duplicate" });
      },
    },
    {
      // Twilio -> Konnex: inbound SMS on the messaging service. A STOP reply
      // withdraws SMS consent (Twilio itself blocks further sends to that
      // number). The signature proves the request came from Twilio.
      method: "POST",
      path: "/webhooks/twilio",
      handler: async (req) => {
        const token = process.env.TWILIO_AUTH_TOKEN;
        const url = process.env.TWILIO_WEBHOOK_URL;
        if (!token || !url) throw notFound("Webhook not configured");
        const form = new URLSearchParams(req.body ?? "");
        if (!twilioSignatureValid(req.headers["x-twilio-signature"], url, form, token)) throw new ApiError(403, "Forbidden");
        const word = (form.get("Body") ?? "").trim().toUpperCase();
        const isStop = form.get("OptOutType") === "STOP" || STOP_WORDS.has(word);
        const from = form.get("From");
        if (isStop && from && /^\+44\d{9,10}$/.test(from)) {
          await eventBus().put(unsubscribeRecord({ channel: "sms", phone: from, via: "twilio", key: form.get("MessageSid") ?? `${from}|${word}` }));
        }
        // No reply text: Twilio sends its own opt-out confirmation.
        return { status: 204 };
      },
    },
  ];
}
