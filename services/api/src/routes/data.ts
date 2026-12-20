import { z } from "zod";
import { getAccount } from "../domain/account";
import { BasketError, readBasket, setLine } from "../domain/basket";
import { getCatalogue, getStock, health } from "../domain/catalogue";
import { checkDiscount } from "../domain/discount";
import { recordProductEvent } from "../domain/events";
import { getOrder } from "../domain/orders";
import { searchProducts } from "../domain/search";
import { runtime } from "../platform/config";
import { notFound } from "../platform/errors";
import { json, parseBody, type Route } from "../platform/http";

const SKU = /^KX\d{4}-\d{2}$/;
const ORDER_NUMBER = /^KX-\d{6,}$/;

const BasketLine = z.object({
  basketRef: z.string().uuid().nullish(),
  sku: z.string().regex(SKU),
  qty: z.number().int().min(0).max(20),
  mode: z.enum(["add", "set"]).default("add"),
});

const ProductEvent = z.object({
  event: z.enum(["view_item_list", "select_item", "view_item", "add_to_cart", "remove_from_cart", "begin_checkout"]),
  sessionId: z.string().uuid(),
  listName: z.string().max(80).nullable().optional(),
  skus: z.array(z.string().regex(/^KX\d{4}-\d{2}$|^\d+$/)).max(20),
  device: z.enum(["mobile", "tablet", "desktop"]).optional(),
  utmSource: z.string().max(60).nullable().optional(),
});

/**
 * Routes served by the data API function, inside the VPC. Everything here
 * is a PostgreSQL read or write; nothing calls a third party.
 */
export const dataRoutes: Route[] = [
  {
    method: "GET",
    path: "/health",
    handler: async () => json({ ok: true, runtime: runtime(), version: process.env.VERSION ?? "local", db: await health() }),
  },
  {
    method: "GET",
    path: "/catalogue",
    handler: async () => json(await getCatalogue(), 200, { "cache-control": "public, max-age=60" }),
  },
  {
    method: "GET",
    path: "/search",
    handler: async (req) => json(await searchProducts((req.query.get("q") ?? "").slice(0, 100))),
  },
  {
    method: "GET",
    path: "/stock/{slug}",
    handler: async (req) => json({ stock: await getStock(req.params.slug) }),
  },
  {
    // The basket ref is an unguessable id the storefront keeps in an httpOnly cookie.
    method: "GET",
    path: "/basket",
    handler: async (req) => json({ lines: await readBasket(req.headers["x-basket-ref"]) }),
  },
  {
    method: "POST",
    path: "/basket/lines",
    handler: async (req) => {
      const input = parseBody(req, BasketLine, "Invalid basket line");
      try {
        const basketRef = await setLine(input.basketRef ?? undefined, input.sku, input.qty, input.mode);
        return json({ basketRef: basketRef || null, lines: await readBasket(basketRef) });
      } catch (e) {
        if (e instanceof BasketError) {
          return json({ error: e.message, basketRef: input.basketRef ?? null, lines: await readBasket(input.basketRef ?? undefined) }, 409);
        }
        throw e;
      }
    },
  },
  {
    // Early check for the basket page; checkout validates again in its transaction.
    method: "POST",
    path: "/discount/check",
    handler: async (req) => {
      const input = parseBody(req, z.object({ code: z.string().max(40), email: z.string().email().max(254).optional() }));
      const r = await checkDiscount(input.code, input.email?.toLowerCase() ?? null);
      return json(r.ok ? { ok: true, code: r.code, percentOff: r.percentOff } : { ok: false, reason: r.reason });
    },
  },
  {
    method: "POST",
    path: "/events",
    handler: async (req) => {
      const e = ProductEvent.safeParse(req.body ? JSON.parse(req.body) : null);
      if (e.success) await recordProductEvent(e.data);
      return { status: 204 };
    },
  },
  {
    // Only the browser that placed the order holds its token.
    method: "GET",
    path: "/orders/{number}",
    handler: async (req) => {
      const token = req.headers["x-order-token"] ?? "";
      if (!ORDER_NUMBER.test(req.params.number)) throw notFound("Order not found");
      const o = await getOrder({ orderNumber: req.params.number, orderToken: token });
      if (!o) throw notFound("Order not found");
      return json(o);
    },
  },
  {
    method: "GET",
    path: "/account",
    auth: true,
    handler: async (req) => json(await getAccount(req.claims!)),
  },
];
