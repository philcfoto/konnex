import { NextResponse } from "next/server";
import { z } from "zod";
import { bad, body } from "@/lib/http";
import { verifySms } from "@/lib/signup";

const Input = z.object({ ref: z.string().uuid(), otp: z.string().regex(/^\d{4,10}$/) });

export async function POST(req: Request) {
  const input = await body(req, Input);
  if (!input) return bad("Enter the 6-digit code.");
  try {
    const r = await verifySms(input.ref, input.otp);
    return NextResponse.json(r, { status: r.status === "error" ? 400 : 200 });
  } catch (e) {
    console.error("verify failed", e);
    return bad("We couldn't check that code just now.", 502);
  }
}
