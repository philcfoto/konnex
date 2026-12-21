import { z } from "zod";
import { getAccount } from "../domain/account";
import { BasketError, readBasket, setLine } from "../domain/basket";
import { getStock, health } from "../domain/catalogue";
import { checkDiscount } from "../domain/discount";
import { recordProductEvent } from "../domain/events";
import { getCatalogue, searchSlugs } from "../domain/legacy-catalogue";
import { getNav, getProductView, listProducts, popularSlugs } from "../domain/listing";
import { getOrder } from "../domain/orders";
import { runtime } from "../platform/config";
import { ApiError, notFound } from "../platform/errors";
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

const list = z.array(z.string().max(60)).max(40).catch([]);
const flag = z.string().nullable().transform((v) => v === "1");
const slug = z.string().regex(/^[a-z0-9-]{1,120}$/).nullable();

/** Listing filters from the query string, with the storefront's own names. */
const ListingParams = z.object({
  category: slug, brandSlug: slug,
  q: z.string().nullable().transform((v) => v?.trim().slice(0, 100) ?? null),
  brand: list, gender: list, activity: list, size: list, colour: list,
  max: z.coerce.number().int().positive().max(100_000).nullable().catch(null),
  stock: flag, sale: flag,
  sort: z.enum(["featured", "new", "price-asc", "price-desc", "rating"]).catch("featured"),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});

/** Public catalogue reads can sit in a cache for a minute; stock is always live. */
const CACHE = { "cache-control": "public, max-age=60" };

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
    handler: async () => json(await getCatalogue(), 200, CACHE),
  },
  {
    method: "GET",
    path: "/search",
    handler: async (req) => json(await searchSlugs((req.query.get("q") ?? "").slice(0, 100))),
  },
  {
    method: "GET",
    path: "/catalogue/nav",
    handler: async () => json(await getNav(), 200, CACHE),
  },
  {
    method: "GET",
    path: "/catalogue/popular",
    handler: async () => json({ slugs: await popularSlugs(100) }, 200, CACHE),
  },
  {
    // One page of a category, brand page, search or the whole shop, with filter counts.
    method: "GET",
    path: "/products",
    handler: async (req) => {
      const one = (k: string) => req.query.get(k);
      const all = (k: string) => req.query.getAll(k);
      const p = ListingParams.safeParse({
        category: one("category"), brandSlug: one("brandSlug"), q: one("q"),
        brand: all("brand"), gender: all("gender"), activity: all("activity"), size: all("size"), colour: all("colour"),
        max: one("max"), stock: one("stock"), sale: one("sale"), sort: one("sort"), page: one("page") ?? 1,
      });
      if (!p.success) throw new ApiError(400, "Invalid product filters");
      return json(await listProducts(p.data), 200, CACHE);
    },
  },
  {
    method: "GET",
    path: "/products/{slug}",
    handler: async (req) => {
      const p = await getProductView(req.params.slug);
      if (!p) throw notFound("Product not found");
      return json(p, 200, CACHE);
    },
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
