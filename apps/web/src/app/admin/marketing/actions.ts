"use server";

import { redirect } from "next/navigation";
import { adminApi, adminGate, CODE_RE, isGate } from "@/lib/admin";
import { ApiError } from "@/lib/api";

// Server actions for the marketing page: open (not customer-bound) codes.

async function run(path: string, body: unknown, done: (r: unknown) => string) {
  const gate = await adminGate();
  if (gate.state !== "ok") redirect("/admin/marketing");
  let msg: string;
  let ok = false;
  try {
    const r = await adminApi(gate, path, body);
    if (isGate(r)) msg = "Your session has ended or lacks admin access.";
    else {
      msg = done(r);
      ok = true;
    }
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    msg = e.message;
  }
  redirect(`/admin/marketing?${ok ? "done" : "error"}=${encodeURIComponent(msg)}#codes`);
}

export async function issueOpenCode(formData: FormData) {
  const prefix = String(formData.get("prefix") ?? "").trim().toUpperCase();
  await run(
    "/admin/discount-codes",
    {
      percentOff: Number(formData.get("percentOff")),
      days: Number(formData.get("days")),
      prefix: prefix || null,
      firstOrderOnly: formData.get("firstOrderOnly") === "on",
    },
    (r) => `Code ${(r as { code: string }).code} issued. It works once, for anyone who has it.`,
  );
}

export async function expireOpenCode(formData: FormData) {
  const code = String(formData.get("code") ?? "");
  if (!CODE_RE.test(code)) redirect("/admin/marketing");
  await run(`/admin/discount-codes/${code}/expire`, {}, () => `${code} expired.`);
}
