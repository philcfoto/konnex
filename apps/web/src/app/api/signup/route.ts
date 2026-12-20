import { NextResponse } from "next/server";
import { z } from "zod";
import { bad, body } from "@/lib/http";
import { isValidEmail, toE164 } from "@/lib/pricing";
import { startEmailSignup, startSmsSignup } from "@/lib/signup";

const Input = z.discriminatedUnion("channel", [
  z.object({ channel: z.literal("email"), email: z.string().trim().toLowerCase().max(254), source: z.enum(["welcome_popup", "hero_form"]) }),
  z.object({ channel: z.literal("sms"), phone: z.string().trim().max(20), source: z.enum(["welcome_popup", "hero_form"]), smsConsent: z.literal(true) }),
]);

/** Welcome pop-up and hero sign-up: Klaviyo for email, Twilio Verify for SMS (stubs until keys exist). */
export async function POST(req: Request) {
  const input = await body(req, Input);
  if (!input) return bad("Check your details and tick the consent box.");
  try {
    if (input.channel === "email") {
      if (!isValidEmail(input.email)) return bad("Enter a valid email address.");
      return NextResponse.json(await startEmailSignup(input.email, input.source));
    }
    const phone = toE164(input.phone);
    if (!phone) return bad("Enter a UK mobile number, like 07700 900123.");
    return NextResponse.json(await startSmsSignup(phone, input.source));
  } catch (e) {
    console.error("signup failed", e);
    return bad("We couldn't sign you up just now. Please try again.", 502);
  }
}
