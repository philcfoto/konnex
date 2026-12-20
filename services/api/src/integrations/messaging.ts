import { createHmac, timingSafeEqual } from "node:crypto";
import { klaviyoBase } from "./klaviyo";

// Klaviyo (marketing email) and Twilio (SMS) clients. Each one is a stub
// until its keys exist: the stub does what the provider would do locally
// and the API response says which mode ran, so the architect view can show
// it. No customer data leaves the server in stub mode.

export const klaviyoEnabled = () => !!process.env.KLAVIYO_PUBLIC_KEY;
export const twilioVerifyEnabled = () =>
  !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_VERIFY_SERVICE_SID);
export const twilioMessagingEnabled = () =>
  twilioVerifyEnabled() && !!(process.env.TWILIO_MESSAGING_SERVICE_SID || process.env.TWILIO_FROM);

const KLAVIYO_REVISION = process.env.KLAVIYO_REVISION ?? "2026-07-15";
const twilioApi = () => (process.env.TWILIO_API_URL ?? "https://api.twilio.com").replace(/\/$/, "");

/**
 * Klaviyo Client Subscriptions API with the public site key. The list uses
 * double opt-in, so Klaviyo sends the confirmation email; its
 * profile-subscribed webhook then calls /api/signup/confirm.
 */
export async function klaviyoSubscribe(email: string, source: string): Promise<void> {
  const listId = source === "hero_form" ? process.env.KLAVIYO_OFFERS_LIST_ID : process.env.KLAVIYO_WELCOME_LIST_ID;
  if (!listId) throw new Error("Klaviyo list id is not set");
  const res = await fetch(
    `${klaviyoBase()}/client/subscriptions?company_id=${encodeURIComponent(process.env.KLAVIYO_PUBLIC_KEY!)}`,
    {
      method: "POST",
      headers: { "content-type": "application/vnd.api+json", accept: "application/vnd.api+json", revision: KLAVIYO_REVISION },
      body: JSON.stringify({
        data: {
          type: "subscription",
          attributes: {
            custom_source: source === "hero_form" ? "Konnex hero banner" : "Konnex welcome pop-up",
            profile: {
              data: {
                type: "profile",
                attributes: {
                  email,
                  subscriptions: { email: { marketing: { consent: "SUBSCRIBED" } } },
                },
              },
            },
          },
          relationships: { list: { data: { type: "list", id: listId } } },
        },
      }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!res.ok) throw new Error(`Klaviyo subscribe failed: ${res.status}`);
}

function twilioAuth() {
  return "Basic " + Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64");
}

async function twilioPost(url: string, form: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { authorization: twilioAuth(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(8000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`Twilio ${res.status}: ${String(body.message ?? "error")}`);
  return body;
}

/** Twilio Verify: texts a one-time code to prove the number. */
export async function twilioStartVerify(to: string): Promise<void> {
  await twilioPost(`https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}/Verifications`, {
    To: to,
    Channel: "sms",
  });
}

export async function twilioCheckVerify(to: string, code: string): Promise<boolean> {
  const body = await twilioPost(
    `https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}/VerificationCheck`,
    { To: to, Code: code },
  );
  return body.status === "approved";
}

/** Twilio Messaging: sends the welcome code (trial accounts reach verified numbers only). */
export async function twilioSend(to: string, text: string): Promise<string | null> {
  const form: Record<string, string> = { To: to, Body: text };
  if (process.env.TWILIO_MESSAGING_SERVICE_SID) form.MessagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
  else form.From = process.env.TWILIO_FROM!;
  const body = await twilioPost(`${twilioApi()}/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`, form);
  return typeof body.sid === "string" ? body.sid : null;
}

/**
 * Checks X-Twilio-Signature: base64 HMAC-SHA1, keyed with the auth token,
 * of the full webhook URL followed by each POST parameter name and value in
 * name order. The URL must be the public one Twilio called
 * (TWILIO_WEBHOOK_URL), since API Gateway doesn't pass the original host.
 */
export function twilioSignatureValid(signature: string | undefined, url: string, params: URLSearchParams, authToken: string): boolean {
  if (!signature || !authToken) return false;
  const keys = [...new Set(params.keys())].sort();
  let data = url;
  for (const k of keys) for (const v of params.getAll(k)) data += k + v;
  const want = createHmac("sha1", authToken).update(data, "utf8").digest("base64");
  const a = Buffer.from(signature), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
