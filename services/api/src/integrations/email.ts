import { SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2";

// Transactional email through Amazon SES (sandbox: verified addresses only).
// Without ORDER_EMAIL_FROM the message is rendered and logged instead, so the
// whole path still runs and can be inspected.
export type OrderPaidEvent = {
  order_number: string;
  customer_ref: string;
  email: string;
  first_name: string;
  total_pence: number;
  subtotal_pence: number;
  discount_pence: number;
  delivery_pence: number;
  vat_pence: number;
  code: string | null;
  ship_to: { name: string; line1: string; line2: string | null; town: string; postcode: string; service: string };
  lines: { sku: string; name: string; colour: string; size: string; qty: number; total_pence: number }[];
};

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const money = (p: number) => gbp.format(p / 100);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function emailMode(): "ses" | "stub" {
  return process.env.ORDER_EMAIL_FROM ? "ses" : "stub";
}

/** Order confirmation, as plain text and simple inline-styled HTML. */
export function renderOrderConfirmation(e: OrderPaidEvent): { subject: string; text: string; html: string } {
  const subject = `Your Konnex order ${e.order_number} is confirmed`;
  const site = process.env.SITE_URL ?? "https://konnex.co.uk";
  const rows = e.lines.map((l) => ({ label: `${l.name} (${l.colour}, ${l.size}) × ${l.qty}`, value: money(l.total_pence) }));
  const sums = [
    { label: "Subtotal", value: money(e.subtotal_pence) },
    ...(e.discount_pence ? [{ label: `Welcome 10%${e.code ? ` (${e.code})` : ""}`, value: `−${money(e.discount_pence)}` }] : []),
    { label: e.ship_to.service === "next_day" ? "Next-day delivery" : "Standard delivery", value: e.delivery_pence ? money(e.delivery_pence) : "Free" },
    { label: "Total", value: money(e.total_pence) },
  ];
  const address = [e.ship_to.name, e.ship_to.line1, e.ship_to.line2, e.ship_to.town, e.ship_to.postcode].filter(Boolean).join(", ");
  const text = [
    `Hi ${e.first_name},`,
    ``,
    `Thanks for your order. This is a demo store, so nothing will be shipped and no money was taken.`,
    ``,
    ...rows.map((r) => `${r.label}  ${r.value}`),
    ``,
    ...sums.map((r) => `${r.label}: ${r.value}`),
    `Includes VAT of ${money(e.vat_pence)}`,
    ``,
    `Delivering to ${address}`,
    ``,
    `View your orders: ${site}/account`,
  ].join("\n");
  const tr = (r: { label: string; value: string }, bold = false) =>
    `<tr><td style="padding:6px 0;${bold ? "font-weight:700" : ""}">${esc(r.label)}</td><td style="padding:6px 0;text-align:right;${bold ? "font-weight:700" : ""}">${esc(r.value)}</td></tr>`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#1d2a24">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border-radius:12px;padding:24px" cellpadding="0" cellspacing="0">
<tr><td style="font-size:22px;font-weight:700;color:#1f4d3a;padding-bottom:4px">Konnex</td></tr>
<tr><td style="font-size:12px;color:#6b6b6b;padding-bottom:16px">Demo store: no real orders, nothing is shipped</td></tr>
<tr><td style="font-size:18px;font-weight:700;padding-bottom:8px">Thanks ${esc(e.first_name)}, your order ${esc(e.order_number)} is confirmed</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-top:1px solid #e5e1d8">
${rows.map((r) => tr(r)).join("\n")}
</table></td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-top:1px solid #e5e1d8;margin-top:8px">
${sums.map((r, i) => tr(r, i === sums.length - 1)).join("\n")}
</table></td></tr>
<tr><td style="font-size:12px;color:#6b6b6b;padding-top:4px">Includes VAT of ${esc(money(e.vat_pence))}</td></tr>
<tr><td style="font-size:14px;padding-top:16px">Delivering to ${esc(address)}</td></tr>
<tr><td style="padding-top:20px"><a href="${esc(site)}/account" style="background:#1f4d3a;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px">View your orders</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

let ses: SESv2Client | null = null;

/** Sends (SES) or logs (stub) the confirmation. Returns which mode ran. */
export async function sendOrderConfirmation(e: OrderPaidEvent): Promise<"ses" | "stub"> {
  const msg = renderOrderConfirmation(e);
  if (emailMode() === "stub") {
    console.log(JSON.stringify({ level: "INFO", msg: "order email (stub, not sent)", to: e.email, subject: msg.subject, text: msg.text }));
    return "stub";
  }
  ses ??= new SESv2Client({});
  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: process.env.ORDER_EMAIL_FROM,
      Destination: { ToAddresses: [e.email] },
      Content: {
        Simple: {
          Subject: { Data: msg.subject, Charset: "UTF-8" },
          Body: { Text: { Data: msg.text, Charset: "UTF-8" }, Html: { Data: msg.html, Charset: "UTF-8" } },
        },
      },
      ...(process.env.SES_CONFIGURATION_SET ? { ConfigurationSetName: process.env.SES_CONFIGURATION_SET } : {}),
    }),
  );
  return "ses";
}
