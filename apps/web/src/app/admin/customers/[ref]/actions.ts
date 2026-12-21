"use server";

import { redirect } from "next/navigation";
import { adminApi, adminGate, CODE_RE, isGate, UUID_RE } from "@/lib/admin";
import { ApiError } from "@/lib/api";

// Server actions for the customer page. The admin API validates, checks the
// admin group, audits each change and writes the outbox event that carries
// it to Salesforce and Klaviyo (ADR 0011).

async function run(ref: string, path: string, body: unknown, done: string) {
  const gate = await adminGate();
  if (gate.state !== "ok") redirect(`/admin/customers/${ref}`);
  let error: string | null = null;
  try {
    const r = await adminApi(gate, path, body);
    if (isGate(r)) error = "Your session has ended or lacks admin access.";
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    error = e.message;
  }
  redirect(`/admin/customers/${ref}?${error ? `error=${encodeURIComponent(error)}` : `done=${encodeURIComponent(done)}`}`);
}

function refOf(formData: FormData): string {
  const ref = String(formData.get("ref") ?? "");
  if (!UUID_RE.test(ref)) redirect("/admin/customers");
  return ref;
}

export async function setConsent(formData: FormData) {
  const ref = refOf(formData);
  const channel = String(formData.get("channel") ?? "");
  if (channel !== "email" && channel !== "sms") redirect(`/admin/customers/${ref}`);
  const granted = formData.get("granted") === "true";
  const what = channel === "email" ? "Email" : "SMS";
  await run(ref, `/admin/customers/${ref}/consent`, { channel, granted }, `${what} marketing turned ${granted ? "on" : "off"}.`);
}

export async function addNote(formData: FormData) {
  const ref = refOf(formData);
  const body = String(formData.get("body") ?? "").trim();
  if (!body) redirect(`/admin/customers/${ref}?error=${encodeURIComponent("Write the note first.")}`);
  await run(ref, `/admin/customers/${ref}/notes`, { body }, "Note added.");
}

export async function resync(formData: FormData) {
  const ref = refOf(formData);
  await run(ref, `/admin/customers/${ref}/resync`, {}, "Queued for Salesforce and Klaviyo.");
}

export async function issueCode(formData: FormData) {
  const ref = refOf(formData);
  const percentOff = Number(formData.get("percentOff"));
  const days = Number(formData.get("days"));
  await run(ref, "/admin/discount-codes", { percentOff, days, customerRef: ref }, `Goodwill code for ${percentOff}% off issued.`);
}

export async function expireCode(formData: FormData) {
  const ref = refOf(formData);
  const code = String(formData.get("code") ?? "");
  if (!CODE_RE.test(code)) redirect(`/admin/customers/${ref}`);
  await run(ref, `/admin/discount-codes/${code}/expire`, {}, `${code} expired.`);
}
