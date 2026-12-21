"use server";

import { redirect } from "next/navigation";
import { adminApi, adminGate, isGate } from "@/lib/admin";
import { ApiError } from "@/lib/api";

/**
 * Marks an order dispatched through the admin API. The API validates the
 * input, checks the admin group, writes the shipment, outbox event and audit
 * row in one transaction, and refuses an order that isn't paid.
 */
export async function dispatch(formData: FormData) {
  const number = String(formData.get("orderNumber") ?? "");
  if (!/^KX-\d{6,}$/.test(number)) redirect("/admin/orders");
  const gate = await adminGate();
  if (gate.state !== "ok") redirect(`/admin/orders/${number}`);
  let error: string | null = null;
  try {
    const r = await adminApi(gate, `/admin/orders/${number}/dispatch`, {
      carrier: String(formData.get("carrier") ?? ""),
      service: String(formData.get("service") ?? "standard"),
      trackingRef: String(formData.get("trackingRef") ?? ""),
    });
    if (isGate(r)) error = "Your session has ended or lacks admin access.";
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    error = e.message;
  }
  redirect(`/admin/orders/${number}?${error ? `error=${encodeURIComponent(error)}` : "dispatched=1"}`);
}
