import { z } from "zod";
import { actorOf, CARRIERS, dispatchOrder, getDashboard, getOrderDetail, listAudit, listOrders, ORDER_STATUSES } from "../domain/admin";
import { adjustStock, getProductDetail, listProducts, PRODUCT_STATUSES, setPrice, STOCK_REASONS, updateProduct } from "../domain/admin-catalogue";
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
];
