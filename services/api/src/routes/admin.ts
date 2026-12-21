import { z } from "zod";
import { actorOf, CARRIERS, dispatchOrder, getDashboard, getOrderDetail, listAudit, listOrders, ORDER_STATUSES } from "../domain/admin";
import { adjustStock, getProductDetail, listProducts, PRODUCT_STATUSES, setPrice, STOCK_REASONS, updateProduct } from "../domain/admin-catalogue";
import {
  addNote, exportSegment, expireCode, getCustomerDetail, getMarketing, issueCode, listCustomers, removeAddress, resync, saveAddress, setConsent, updateProfile,
} from "../domain/admin-customers";
import { dismissIssue, getIntegrations, relayNow, requestRun, retryIssue } from "../domain/admin-integrations";
import { badRequest, notFound } from "../platform/errors";
import { json, parseBody, type Route } from "../platform/http";

const ORDER_NUMBER = /^KX-\d{6,}$/;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SKU = /^KX\d{4}-\d{2}$/;

const ProductUpdate = z
  .object({
    name: z.string().trim().min(3).max(120),
    tagline: z.string().trim().max(200).nullable(),
    description: z.string().trim().max(4000).nullable(),
    status: z.enum(PRODUCT_STATUSES),
    isNew: z.boolean(),
  })
  .partial();

const Price = z.object({
  amount: z.number().int().min(1).max(1_000_000),
  was: z.number().int().min(1).max(1_000_000).nullable().default(null),
});

const StockAdjustment = z.object({
  warehouse: z.string().regex(/^[A-Z0-9]{2,10}$/),
  quantity: z.number().int().min(-10_000).max(10_000).refine((q) => q !== 0),
  reason: z.enum(STOCK_REASONS),
  reference: z.string().trim().max(60).nullable().default(null),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEGMENT = /^[a-z_]{2,40}$/;
const ISSUE_ID = /^\d{1,12}$/;
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const Profile = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  email: z.string().trim().toLowerCase().email().max(200),
  // UK mobiles and landlines as E.164, as the customer table requires.
  phone: z.preprocess(blankToNull, z.string().trim().regex(/^\+44[0-9]{9,10}$/).nullable()),
  dateOfBirth: z.preprocess(blankToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => {
    const t = Date.parse(d);
    return !Number.isNaN(t) && t < Date.now() - 13 * 365.25 * 864e5 && t > Date.parse("1900-01-01");
  }).nullable()),
});
const Address = z.object({
  line1: z.string().trim().min(1).max(100),
  line2: z.preprocess(blankToNull, z.string().trim().max(100).nullable()).default(null),
  town: z.string().trim().min(1).max(60),
  county: z.preprocess(blankToNull, z.string().trim().max(60).nullable()).default(null),
  postcode: z.string().trim().toUpperCase().transform((p) => p.replace(/\s+/g, "").replace(/^(.+)(\d[A-Z]{2})$/, "$1 $2"))
    .pipe(z.string().regex(/^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}$/)),
  isDefault: z.boolean().default(false),
});
const SYSTEM = /^[a-z_]{2,20}$/;
const Dismiss = z.object({ note: z.string().trim().min(3).max(500) });
const RunRequest = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("reconcile") }),
  z.object({ kind: z.literal("backfill"), system: z.enum(["salesforce", "klaviyo"]), limit: z.number().int().min(1).max(2000).default(200) }),
]);
const CODE = /^[A-Z0-9-]{4,20}$/;

const Consent = z.object({ channel: z.enum(["email", "sms"]), granted: z.boolean() });
const Note = z.object({ body: z.string().trim().min(1).max(2000) });
const IssueCode = z.object({
  percentOff: z.number().int().min(1).max(50),
  days: z.number().int().min(1).max(365),
  customerRef: z.string().regex(UUID).nullable().default(null),
  prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,10}$/).nullable().default(null),
  firstOrderOnly: z.boolean().default(false),
});

const Dispatch = z.object({
  carrier: z.enum(CARRIERS),
  service: z.enum(["standard", "next_day", "click_collect"]).default("standard"),
  trackingRef: z.string().trim().regex(/^[A-Za-z0-9-]{6,40}$/),
});

/**
 * Routes served by the admin API function (ADR 0011), inside the VPC. Every
 * route needs a Cognito token in the "admin" group: API Gateway's JWT
 * authoriser checks the token, the router checks the group.
 */
export const adminRoutes: Route[] = [
  {
    method: "GET",
    path: "/admin/dashboard",
    admin: true,
    handler: async (req) => {
      const days = Number(req.query.get("days") ?? 30);
      if (![7, 30, 90].includes(days)) throw badRequest("days must be 7, 30 or 90");
      return json(await getDashboard(days));
    },
  },
  {
    method: "GET",
    path: "/admin/orders",
    admin: true,
    handler: async (req) => {
      const status = req.query.get("status") || undefined;
      if (status && !(ORDER_STATUSES as readonly string[]).includes(status)) throw badRequest("Unknown status");
      const page = Number(req.query.get("page") ?? 1);
      return json(
        await listOrders({
          q: (req.query.get("q") ?? "").slice(0, 100),
          status: status as (typeof ORDER_STATUSES)[number] | undefined,
          page: Number.isInteger(page) && page > 0 && page < 10_000 ? page : 1,
        }),
      );
    },
  },
  {
    method: "GET",
    path: "/admin/orders/{number}",
    admin: true,
    handler: async (req) => {
      if (!ORDER_NUMBER.test(req.params.number)) throw notFound("Order not found");
      const o = await getOrderDetail(req.params.number);
      if (!o) throw notFound("Order not found");
      return json(o);
    },
  },
  {
    method: "POST",
    path: "/admin/orders/{number}/dispatch",
    admin: true,
    handler: async (req) => {
      if (!ORDER_NUMBER.test(req.params.number)) throw notFound("Order not found");
      const input = parseBody(req, Dispatch, "Choose a carrier and enter a tracking number (6 to 40 letters, digits or dashes)");
      return json(await dispatchOrder(actorOf(req.claims!), req.params.number, input));
    },
  },
  {
    method: "GET",
    path: "/admin/audit",
    admin: true,
    handler: async (req) => json({ entries: await listAudit({ limit: Number(req.query.get("limit") ?? 100) || 100 }) }),
  },
  // ---------- Step 2: catalogue and stock ----------
  {
    method: "GET",
    path: "/admin/products",
    admin: true,
    handler: async (req) => {
      const status = req.query.get("status") || undefined;
      if (status && !(PRODUCT_STATUSES as readonly string[]).includes(status)) throw badRequest("Unknown status");
      const category = req.query.get("category") || undefined;
      if (category && !SLUG.test(category)) throw badRequest("Unknown category");
      const page = Number(req.query.get("page") ?? 1);
      return json(
        await listProducts({
          q: (req.query.get("q") ?? "").slice(0, 100),
          status: status as (typeof PRODUCT_STATUSES)[number] | undefined,
          category,
          page: Number.isInteger(page) && page > 0 && page < 10_000 ? page : 1,
        }),
      );
    },
  },
  {
    method: "GET",
    path: "/admin/products/{slug}",
    admin: true,
    handler: async (req) => {
      if (!SLUG.test(req.params.slug)) throw notFound("Product not found");
      const p = await getProductDetail(req.params.slug);
      if (!p) throw notFound("Product not found");
      return json(p);
    },
  },
  {
    method: "POST",
    path: "/admin/products/{slug}",
    admin: true,
    handler: async (req) => {
      if (!SLUG.test(req.params.slug)) throw notFound("Product not found");
      const input = parseBody(req, ProductUpdate, "Check the product fields: a name of 3 to 120 characters, a tagline up to 200 and a description up to 4,000");
      return json(await updateProduct(actorOf(req.claims!), req.params.slug, input));
    },
  },
  {
    method: "POST",
    path: "/admin/variants/{sku}/price",
    admin: true,
    handler: async (req) => {
      if (!SKU.test(req.params.sku)) throw notFound("Variant not found");
      const input = parseBody(req, Price, "Enter the price in pence, as a whole number above 0");
      return json(await setPrice(actorOf(req.claims!), req.params.sku, input));
    },
  },
  {
    method: "POST",
    path: "/admin/variants/{sku}/stock",
    admin: true,
    handler: async (req) => {
      if (!SKU.test(req.params.sku)) throw notFound("Variant not found");
      const input = parseBody(req, StockAdjustment, "Enter a whole number between -10,000 and 10,000 (not 0), a warehouse and a reason");
      return json(await adjustStock(actorOf(req.claims!), req.params.sku, input));
    },
  },
  // ---------- Step 3: customers and marketing ----------
  {
    method: "GET",
    path: "/admin/customers",
    admin: true,
    handler: async (req) => {
      const segment = req.query.get("segment") || undefined;
      if (segment && !SEGMENT.test(segment)) throw badRequest("Unknown segment");
      const page = Number(req.query.get("page") ?? 1);
      return json(
        await listCustomers({
          q: (req.query.get("q") ?? "").slice(0, 100),
          segment,
          page: Number.isInteger(page) && page > 0 && page < 10_000 ? page : 1,
        }),
      );
    },
  },
  {
    method: "GET",
    path: "/admin/customers/{ref}",
    admin: true,
    handler: async (req) => {
      if (!UUID.test(req.params.ref)) throw notFound("Customer not found");
      const c = await getCustomerDetail(req.params.ref);
      if (!c) throw notFound("Customer not found");
      return json(c);
    },
  },
  {
    method: "POST",
    path: "/admin/customers/{ref}/consent",
    admin: true,
    handler: async (req) => {
      if (!UUID.test(req.params.ref)) throw notFound("Customer not found");
      const input = parseBody(req, Consent, "Choose email or SMS, and on or off");
      return json(await setConsent(actorOf(req.claims!), req.params.ref, input.channel, input.granted));
    },
  },
  {
    method: "POST",
    path: "/admin/customers/{ref}/notes",
    admin: true,
    handler: async (req) => {
      if (!UUID.test(req.params.ref)) throw notFound("Customer not found");
      const input = parseBody(req, Note, "Write a note of up to 2,000 characters");
      return json(await addNote(actorOf(req.claims!), req.params.ref, input.body));
    },
  },
  {
    method: "POST",
    path: "/admin/customers/{ref}/resync",
    admin: true,
    handler: async (req) => {
      if (!UUID.test(req.params.ref)) throw notFound("Customer not found");
      return json(await resync(actorOf(req.claims!), req.params.ref));
    },
  },
  {
    method: "GET",
    path: "/admin/marketing",
    admin: true,
    handler: async () => json(await getMarketing()),
  },
  {
    method: "POST",
    path: "/admin/discount-codes",
    admin: true,
    handler: async (req) => {
      const input = parseBody(req, IssueCode, "Choose 1 to 50% off, valid for 1 to 365 days");
      return json(await issueCode(actorOf(req.claims!), input), 201);
    },
  },
  {
    method: "POST",
    path: "/admin/discount-codes/{code}/expire",
    admin: true,
    handler: async (req) => {
      if (!CODE.test(req.params.code)) throw notFound("Code not found");
      await expireCode(actorOf(req.claims!), req.params.code);
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/admin/segments/{segment}/export",
    admin: true,
    handler: async (req) => {
      if (!SEGMENT.test(req.params.segment)) throw notFound("Segment not found");
      return json(await exportSegment(actorOf(req.claims!), req.params.segment));
    },
  },
  // Step 4: integrations.
  {
    method: "GET",
    path: "/admin/integrations",
    admin: true,
    handler: async (req) => {
      const status = req.query.get("status") === "resolved" ? "resolved" : "open";
      const system = req.query.get("system") || undefined;
      if (system && !SYSTEM.test(system)) throw badRequest("Unknown system");
      return json(await getIntegrations({ status, system, problem: req.query.get("problem") || undefined }));
    },
  },
  {
    method: "POST",
    path: "/admin/integrations/issues/{id}/retry",
    admin: true,
    handler: async (req) => {
      if (!ISSUE_ID.test(req.params.id)) throw notFound("Issue not found");
      await retryIssue(actorOf(req.claims!), Number(req.params.id));
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/admin/integrations/issues/{id}/dismiss",
    admin: true,
    handler: async (req) => {
      if (!ISSUE_ID.test(req.params.id)) throw notFound("Issue not found");
      const { note } = parseBody(req, Dismiss, "Write a short note (3 to 500 characters) on how it was handled");
      await dismissIssue(actorOf(req.claims!), Number(req.params.id), note);
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/admin/integrations/runs",
    admin: true,
    handler: async (req) => {
      await requestRun(actorOf(req.claims!), parseBody(req, RunRequest, "Choose a reconcile, or a backfill for Salesforce or Klaviyo"));
      return json({ ok: true }, 202);
    },
  },
  {
    method: "POST",
    path: "/admin/integrations/outbox/relay",
    admin: true,
    handler: async (req) => json(await relayNow(actorOf(req.claims!))),
  },
  // Full customer editing (0017_admin_customer_edit.sql).
  {
    method: "POST",
    path: "/admin/customers/{ref}/profile",
    admin: true,
    handler: async (req) => {
      if (!UUID.test(req.params.ref)) throw notFound("Customer not found");
      const input = parseBody(req, Profile, "Check the details: first and last name, a valid email, a UK phone as +44… and a date of birth (at least 13 years ago)");
      return json(await updateProfile(actorOf(req.claims!), req.params.ref, input));
    },
  },
  {
    method: "POST",
    path: "/admin/customers/{ref}/addresses",
    admin: true,
    handler: async (req) => {
      if (!UUID.test(req.params.ref)) throw notFound("Customer not found");
      await saveAddress(actorOf(req.claims!), req.params.ref, null, parseBody(req, Address, "Enter the first line, town and a UK postcode"));
      return json({ ok: true }, 201);
    },
  },
  {
    method: "POST",
    path: "/admin/customers/{ref}/addresses/{id}",
    admin: true,
    handler: async (req) => {
      if (!UUID.test(req.params.ref) || !ISSUE_ID.test(req.params.id)) throw notFound("Address not found");
      await saveAddress(actorOf(req.claims!), req.params.ref, Number(req.params.id), parseBody(req, Address, "Enter the first line, town and a UK postcode"));
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/admin/customers/{ref}/addresses/{id}/remove",
    admin: true,
    handler: async (req) => {
      if (!UUID.test(req.params.ref) || !ISSUE_ID.test(req.params.id)) throw notFound("Address not found");
      await removeAddress(actorOf(req.claims!), req.params.ref, Number(req.params.id));
      return json({ ok: true });
    },
  },
];
