import type { OrderView } from "@konnex/commerce/types";
import { query } from "../platform/db";
import type { Claims } from "../platform/http";
import { ordersForCustomer } from "./orders";

export type Account = {
  email: string | null;
  firstName: string | null;
  customerRef: string | null;
  /** How this login was tied to a customer record. */
  linked: "existing" | "by_email" | "none";
  orders: OrderView[];
};

const verified = (v: Claims["email_verified"]) => v === true || v === "true";

/**
 * The signed-in shopper. Cognito proves who they are; PostgreSQL holds the
 * customer (ADR 0006), joined by customer.cognito_sub. The first sign-in
 * with a verified email links an existing customer with that email, so
 * guest orders placed before the account existed show up straight away.
 */
export async function getAccount(claims: Claims): Promise<Account> {
  let row = (
    await query<{ id: string; email: string; first_name: string; customer_ref: string }>(
      `SELECT id, email::text, first_name, customer_ref::text FROM customer WHERE cognito_sub = $1 AND deleted_at IS NULL`,
      [claims.sub],
    )
  )[0];
  let linked: Account["linked"] = row ? "existing" : "none";
  if (!row && claims.email && verified(claims.email_verified)) {
    row = (
      await query<{ id: string; email: string; first_name: string; customer_ref: string }>(
        `UPDATE customer SET cognito_sub = $1
          WHERE email = $2 AND cognito_sub IS NULL AND deleted_at IS NULL
          RETURNING id, email::text, first_name, customer_ref::text`,
        [claims.sub, claims.email.toLowerCase()],
      )
    )[0];
    if (row) linked = "by_email";
  }
  if (!row) return { email: claims.email ?? null, firstName: claims.given_name ?? null, customerRef: null, linked, orders: [] };
  return {
    email: row.email,
    firstName: row.first_name,
    customerRef: row.customer_ref,
    linked,
    orders: await ordersForCustomer(row.id),
  };
}
