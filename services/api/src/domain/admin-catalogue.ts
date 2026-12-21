import type { PoolClient } from "pg";
import { query, tx } from "../platform/db";
import { ApiError } from "../platform/errors";
import { relaySoon } from "../platform/outbox";
import { audit, listAudit, type Actor, type AuditRow } from "./admin";

// Admin console step 2: catalogue and stock (ADR 0011). Grants in
// 0014_admin_catalogue.sql. Every change writes an audit row and an outbox
// event in its transaction: product.changed (copy, status, price) or
// stock.adjusted. Notify revalidates the storefront's catalogue on both, and
// later channel adapters (eBay, TikTok Shop, Meta) can listen to the same
// events.

export const PRODUCT_STATUSES = ["draft", "live", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];
export const STOCK_REASONS = ["receipt", "adjustment"] as const;

export type ProductRow = {
  slug: string; name: string; brand: string; category: string | null; status: string; isNew: boolean;
  variants: number; priceFrom: number | null; priceTo: number | null; available: number; updatedAt: string;
};

export const PRODUCT_PAGE_SIZE = 50;

export async function listProducts(opts: { q?: string; status?: ProductStatus; category?: string; page?: number }) {
  const page = Math.max(1, opts.page ?? 1);
  const where: string[] = [];
  const params: unknown[] = [];
  const q = opts.q?.trim();
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    where.push(`(p.name ILIKE $${params.length} OR b.name ILIKE $${params.length} OR EXISTS (SELECT 1 FROM variant x WHERE x.product_id = p.id AND x.sku ILIKE $${params.length}))`);
  }
  if (opts.status) {
    params.push(opts.status);
    where.push(`p.status = $${params.length}`);
  }
  if (opts.category) {
    params.push(opts.category);
    where.push(`EXISTS (SELECT 1 FROM product_category pc JOIN category c ON c.id = pc.category_id WHERE pc.product_id = p.id AND c.slug = $${params.length})`);
  }
  params.push(PRODUCT_PAGE_SIZE, (page - 1) * PRODUCT_PAGE_SIZE);
  const rows = await query<{
    slug: string; name: string; brand: string; category: string | null; status: string; is_new: boolean; variants: string;
    price_from: number | null; price_to: number | null; available: string | null; updated_at: Date; full_count: string;
  }>(
    `SELECT p.slug, p.name, b.name AS brand,
            (SELECT c.name FROM product_category pc JOIN category c ON c.id = pc.category_id WHERE pc.product_id = p.id AND pc.is_primary) AS category,
            p.status, p.is_new,
            (SELECT count(*) FROM variant v WHERE v.product_id = p.id AND v.status = 'live') AS variants,
            (SELECT min(cp.amount_pence) FROM variant v JOIN current_price cp ON cp.variant_id = v.id WHERE v.product_id = p.id AND v.status = 'live') AS price_from,
            (SELECT max(cp.amount_pence) FROM variant v JOIN current_price cp ON cp.variant_id = v.id WHERE v.product_id = p.id AND v.status = 'live') AS price_to,
            (SELECT sum(a.available) FROM variant v JOIN available_stock a ON a.variant_id = v.id WHERE v.product_id = p.id AND v.status = 'live') AS available,
            p.updated_at, count(*) OVER () AS full_count
       FROM product p JOIN brand b ON b.id = p.brand_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY p.name
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const categories = await query<{ slug: string; name: string }>(
    `SELECT DISTINCT c.slug, c.name FROM category c JOIN product_category pc ON pc.category_id = c.id AND pc.is_primary ORDER BY c.name`,
  );
  return {
    products: rows.map<ProductRow>((r) => ({
      slug: r.slug, name: r.name, brand: r.brand, category: r.category, status: r.status, isNew: r.is_new, variants: Number(r.variants),
      priceFrom: r.price_from, priceTo: r.price_to, available: Number(r.available ?? 0), updatedAt: r.updated_at.toISOString(),
    })),
    total: rows.length ? Number(rows[0].full_count) : 0,
    page,
    pageSize: PRODUCT_PAGE_SIZE,
    categories,
  };
}

export type VariantDetail = {
  sku: string; colour: string; size: string; status: string;
  price: number | null; was: number | null; vatRateBp: number | null;
  onHand: number; reserved: number; available: number; sold90d: number;
};

export type ProductDetail = {
  slug: string; name: string; brand: string; categories: string[]; gender: string | null; tagline: string | null; description: string | null;
  status: string; isNew: boolean; rating: number | null; reviewCount: number; updatedAt: string;
  variants: VariantDetail[];
  warehouses: { code: string; name: string }[];
  movements: { at: string; sku: string; warehouse: string; quantity: number; reason: string; reference: string | null }[];
  priceHistory: { sku: string; amount: number; was: number | null; from: string; to: string | null }[];
  audit: AuditRow[];
};

export async function getProductDetail(slug: string): Promise<ProductDetail | null> {
  const [p] = await query<{
    id: string; slug: string; name: string; brand: string; gender: string | null; tagline: string | null; description: string | null; status: string;
    is_new: boolean; rating: string | null; review_count: number; updated_at: Date; categories: string[];
  }>(
    `SELECT p.id, p.slug, p.name, b.name AS brand, p.gender, p.tagline, p.description, p.status, p.is_new, p.rating, p.review_count, p.updated_at,
            coalesce((SELECT array_agg(c.name ORDER BY pc.is_primary DESC, c.name) FROM product_category pc JOIN category c ON c.id = pc.category_id WHERE pc.product_id = p.id), '{}') AS categories
       FROM product p JOIN brand b ON b.id = p.brand_id WHERE p.slug = $1`,
    [slug],
  );
  if (!p) return null;
  const [variants, warehouses, movements, priceHistory, auditRows] = await Promise.all([
    query<{ sku: string; colour: string; size: string; status: string; amount_pence: number | null; was_pence: number | null; vat_rate_bp: number | null; on_hand: string | null; reserved: string | null; sold: string | null }>(
      `SELECT v.sku, v.colour, v.size, v.status, cp.amount_pence, cp.was_pence, cp.vat_rate_bp,
              (SELECT sum(on_hand) FROM stock_level s WHERE s.variant_id = v.id) AS on_hand,
              (SELECT sum(reserved) FROM stock_level s WHERE s.variant_id = v.id) AS reserved,
              (SELECT sum(ol.quantity) FROM order_line ol JOIN orders o ON o.id = ol.order_id
                WHERE ol.variant_id = v.id AND o.status <> 'cancelled' AND o.placed_at > now() - interval '90 days') AS sold
         FROM variant v LEFT JOIN current_price cp ON cp.variant_id = v.id
        WHERE v.product_id = $1 ORDER BY v.id`,
      [p.id],
    ),
    query<{ code: string; name: string }>(`SELECT code, name FROM warehouse ORDER BY id`),
    query<{ occurred_at: Date; sku: string; warehouse: string; quantity: number; reason: string; reference: string | null }>(
      `SELECT m.occurred_at, v.sku, w.code AS warehouse, m.quantity, m.reason, m.reference
         FROM stock_movement m JOIN variant v ON v.id = m.variant_id JOIN warehouse w ON w.id = m.warehouse_id
        WHERE v.product_id = $1 ORDER BY m.occurred_at DESC, m.id DESC LIMIT 12`,
      [p.id],
    ),
    query<{ sku: string; amount_pence: number; was_pence: number | null; valid_from: Date; valid_to: Date | null }>(
      `SELECT v.sku, pr.amount_pence, pr.was_pence, pr.valid_from, pr.valid_to
         FROM price pr JOIN variant v ON v.id = pr.variant_id
        WHERE v.product_id = $1 AND pr.valid_to IS NOT NULL ORDER BY pr.valid_to DESC LIMIT 20`,
      [p.id],
    ),
    listAudit({ entity: "product", entityId: slug, limit: 20 }),
  ]);
  return {
    slug: p.slug, name: p.name, brand: p.brand, categories: p.categories, gender: p.gender, tagline: p.tagline, description: p.description,
    status: p.status, isNew: p.is_new, rating: p.rating == null ? null : Number(p.rating), reviewCount: p.review_count, updatedAt: p.updated_at.toISOString(),
    variants: variants.map((v) => {
      const onHand = Number(v.on_hand ?? 0), reserved = Number(v.reserved ?? 0);
      return {
        sku: v.sku, colour: v.colour, size: v.size, status: v.status, price: v.amount_pence, was: v.was_pence, vatRateBp: v.vat_rate_bp,
        onHand, reserved, available: onHand - reserved, sold90d: Number(v.sold ?? 0),
      };
    }),
    warehouses,
    movements: movements.map((m) => ({ at: m.occurred_at.toISOString(), sku: m.sku, warehouse: m.warehouse, quantity: m.quantity, reason: m.reason, reference: m.reference })),
    priceHistory: priceHistory.map((h) => ({ sku: h.sku, amount: h.amount_pence, was: h.was_pence, from: h.valid_from.toISOString(), to: h.valid_to?.toISOString() ?? null })),
    audit: auditRows,
  };
}

async function emit(c: PoolClient, type: "product.changed" | "stock.adjusted", slug: string, payload: Record<string, unknown>) {
  await c.query(
    `INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload) VALUES ('product', $1, $2, $3)`,
    [slug, type, JSON.stringify({ slug, ...payload })],
  );
}

export type ProductUpdate = { name?: string; tagline?: string | null; description?: string | null; status?: ProductStatus; isNew?: boolean };

/** Edits a product's copy and status. Only the fields given change. */
export async function updateProduct(actor: Actor, slug: string, input: ProductUpdate): Promise<ProductDetail> {
  await tx(async (c) => {
    const [p] = (
      await c.query<{ id: string; name: string; tagline: string | null; description: string | null; status: string; is_new: boolean }>(
        `SELECT id, name, tagline, description, status, is_new FROM product WHERE slug = $1 FOR UPDATE`,
        [slug],
      )
    ).rows;
    if (!p) throw new ApiError(404, "Product not found");
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const cols: Record<string, [string, unknown]> = {
      name: ["name", input.name], tagline: ["tagline", input.tagline], description: ["description", input.description],
      status: ["status", input.status], isNew: ["is_new", input.isNew],
    };
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [key, [col, value]] of Object.entries(cols)) {
      if (value === undefined) continue;
      const old = (p as Record<string, unknown>)[col];
      if (old === value) continue;
      before[key] = old;
      after[key] = value;
      params.push(value);
      sets.push(`${col} = $${params.length}`);
    }
    if (!sets.length) return;
    params.push(p.id);
    await c.query(`UPDATE product SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
    await emit(c, "product.changed", slug, { fields: Object.keys(after) });
    await audit(c, actor, "product.update", "product", slug, before, after);
  });
  await relaySoon();
  return (await getProductDetail(slug))!;
}

/**
 * Sets a variant's price from now on, keeping the old one as history. No row
 * lock is needed: price_one_open (one open price per variant) makes a
 * concurrent second change fail rather than leave two open prices.
 */
export async function setPrice(actor: Actor, sku: string, input: { amount: number; was: number | null }): Promise<ProductDetail> {
  if (input.was != null && input.was <= input.amount) throw new ApiError(400, "The was price must be higher than the new price");
  const slug = await tx(async (c) => {
    const [v] = (
      await c.query<{ id: string; slug: string; amount_pence: number | null; was_pence: number | null; vat_rate_bp: number | null; price_id: string | null }>(
        `SELECT v.id, p.slug, pr.amount_pence, pr.was_pence, pr.vat_rate_bp, pr.id AS price_id
           FROM variant v JOIN product p ON p.id = v.product_id
           LEFT JOIN price pr ON pr.variant_id = v.id AND pr.valid_to IS NULL
          WHERE v.sku = $1`,
        [sku],
      )
    ).rows;
    if (!v) throw new ApiError(404, "Variant not found");
    if (v.amount_pence === input.amount && v.was_pence === input.was) return v.slug;
    if (v.price_id) await c.query(`UPDATE price SET valid_to = now() WHERE id = $1`, [v.price_id]);
    await c.query(
      `INSERT INTO price (variant_id, amount_pence, was_pence, vat_rate_bp, valid_from) VALUES ($1, $2, $3, $4, now())`,
      [v.id, input.amount, input.was, v.vat_rate_bp ?? 2000],
    );
    await emit(c, "product.changed", v.slug, { fields: ["price"], sku });
    await audit(c, actor, "variant.price", "product", v.slug, { sku, amount: v.amount_pence, was: v.was_pence }, { sku, amount: input.amount, was: input.was });
    return v.slug;
  });
  await relaySoon();
  return (await getProductDetail(slug))!;
}

/**
 * Books stock in or out of a warehouse: a stock_movement row and the same
 * change to on_hand. On-hand stock can't drop below what checkout has
 * reserved, so an adjustment never takes stock out of a paid basket.
 */
export async function adjustStock(
  actor: Actor,
  sku: string,
  input: { warehouse: string; quantity: number; reason: (typeof STOCK_REASONS)[number]; reference: string | null },
): Promise<ProductDetail> {
  if (!Number.isInteger(input.quantity) || input.quantity === 0) throw new ApiError(400, "Quantity must be a whole number other than 0");
  const slug = await tx(async (c) => {
    const [v] = (
      await c.query<{ variant_id: string; warehouse_id: string; slug: string }>(
        `SELECT v.id AS variant_id, w.id AS warehouse_id, p.slug
           FROM variant v JOIN product p ON p.id = v.product_id, warehouse w
          WHERE v.sku = $1 AND w.code = $2`,
        [sku, input.warehouse],
      )
    ).rows;
    if (!v) throw new ApiError(404, "Variant or warehouse not found");
    await c.query(
      `INSERT INTO stock_level (variant_id, warehouse_id, on_hand) VALUES ($1, $2, 0) ON CONFLICT (variant_id, warehouse_id) DO NOTHING`,
      [v.variant_id, v.warehouse_id],
    );
    const [s] = (
      await c.query<{ on_hand: number; reserved: number }>(
        `SELECT on_hand, reserved FROM stock_level WHERE variant_id = $1 AND warehouse_id = $2 FOR UPDATE`,
        [v.variant_id, v.warehouse_id],
      )
    ).rows;
    const next = s.on_hand + input.quantity;
    if (next < s.reserved) {
      throw new ApiError(409, `That would leave ${next} on hand, but ${s.reserved} ${s.reserved === 1 ? "is" : "are"} reserved for unpaid checkouts`);
    }
    await c.query(`UPDATE stock_level SET on_hand = $3 WHERE variant_id = $1 AND warehouse_id = $2`, [v.variant_id, v.warehouse_id, next]);
    await c.query(
      `INSERT INTO stock_movement (variant_id, warehouse_id, quantity, reason, reference) VALUES ($1, $2, $3, $4, $5)`,
      [v.variant_id, v.warehouse_id, input.quantity, input.reason, input.reference],
    );
    await emit(c, "stock.adjusted", v.slug, { sku, warehouse: input.warehouse, quantity: input.quantity, on_hand: next });
    await audit(c, actor, "stock.adjust", "product", v.slug,
      { sku, warehouse: input.warehouse, onHand: s.on_hand },
      { sku, warehouse: input.warehouse, onHand: next, quantity: input.quantity, reason: input.reason, reference: input.reference });
    return v.slug;
  });
  await relaySoon();
  return (await getProductDetail(slug))!;
}
