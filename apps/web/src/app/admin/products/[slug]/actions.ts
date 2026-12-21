"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { adminApi, adminGate, isGate, toPence } from "@/lib/admin";
import { ApiError } from "@/lib/api";

// Server actions for the product page. Each calls the admin API (which
// validates, checks the admin group, audits and writes the outbox event),
// then expires this storefront's cached catalogue so the change shows on the
// shop straight away. Notify also revalidates through the hook, for any
// other storefront instance.

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SKU = /^KX\d{4}-\d{2}$/;

async function run(slug: string, path: string, body: unknown, done: string) {
  const gate = await adminGate();
  if (gate.state !== "ok") redirect(`/admin/products/${slug}`);
  let error: string | null = null;
  try {
    const r = await adminApi(gate, path, body);
    if (isGate(r)) error = "Your session has ended or lacks admin access.";
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    error = e.message;
  }
  if (!error) updateTag("catalogue");
  redirect(`/admin/products/${slug}?${error ? `error=${encodeURIComponent(error)}` : `done=${encodeURIComponent(done)}`}`);
}

export async function saveProduct(formData: FormData) {
  const slug = String(formData.get("slug") ?? "");
  if (!SLUG.test(slug)) redirect("/admin/products");
  const text = (k: string) => {
    const v = String(formData.get(k) ?? "").trim();
    return v === "" ? null : v;
  };
  await run(
    slug,
    `/admin/products/${slug}`,
    {
      name: String(formData.get("name") ?? "").trim(),
      tagline: text("tagline"),
      description: text("description"),
      status: String(formData.get("status") ?? ""),
      isNew: formData.get("isNew") === "on",
    },
    "Product saved.",
  );
}

export async function savePrice(formData: FormData) {
  const slug = String(formData.get("slug") ?? "");
  const sku = String(formData.get("sku") ?? "");
  if (!SLUG.test(slug) || !SKU.test(sku)) redirect("/admin/products");
  const amount = toPence(formData.get("amount"));
  if (amount == null || amount < 1) redirect(`/admin/products/${slug}?error=${encodeURIComponent(`Enter a price for ${sku}, such as 129.99`)}`);
  const wasRaw = String(formData.get("was") ?? "").trim();
  const was = wasRaw === "" ? null : toPence(wasRaw);
  if (wasRaw !== "" && was == null) redirect(`/admin/products/${slug}?error=${encodeURIComponent(`The was price for ${sku} isn't a price`)}`);
  await run(slug, `/admin/variants/${sku}/price`, { amount, was }, `Price for ${sku} saved.`);
}

export async function adjustStock(formData: FormData) {
  const slug = String(formData.get("slug") ?? "");
  const sku = String(formData.get("sku") ?? "");
  if (!SLUG.test(slug) || !SKU.test(sku)) redirect("/admin/products");
  const quantity = Number(String(formData.get("quantity") ?? "").trim());
  if (!Number.isInteger(quantity) || quantity === 0) {
    redirect(`/admin/products/${slug}?error=${encodeURIComponent(`Enter a whole number for ${sku}: positive to add stock, negative to remove it`)}`);
  }
  const reference = String(formData.get("reference") ?? "").trim();
  await run(
    slug,
    `/admin/variants/${sku}/stock`,
    { warehouse: String(formData.get("warehouse") ?? ""), quantity, reason: String(formData.get("reason") ?? ""), reference: reference || null },
    `Stock for ${sku} updated.`,
  );
}
