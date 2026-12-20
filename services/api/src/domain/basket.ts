import type { PoolClient } from "pg";
import { query, tx } from "../platform/db";
import type { BasketLine } from "@konnex/commerce/types";

export const BASKET_COOKIE = "kx_basket";
export const MAX_LINE_QTY = 20; // basket_line CHECK (quantity BETWEEN 1 AND 20)

const SHAPES_SQL = `CASE c.slug
  WHEN 'waterproof-jackets' THEN 'jacket' WHEN 'insulated-jackets' THEN 'puffer' WHEN 'fleeces' THEN 'fleece'
  WHEN 'walking-boots' THEN 'boot' WHEN 'trail-shoes' THEN 'shoe' WHEN 'tents' THEN 'tent'
  WHEN 'sleeping-bags' THEN 'bag' WHEN 'backpacks' THEN 'backpack' WHEN 'camp-kitchen' THEN 'stove'
  WHEN 'head-torches' THEN 'torch' WHEN 'snow' THEN 'goggles' ELSE 'jacket' END`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validRef(ref: string | undefined | null): ref is string {
  return !!ref && UUID_RE.test(ref);
}

type LineRow = {
  sku: string; qty: number; product_id: string; slug: string; name: string; brand: string; category: string;
  shape: string; colour: string; hex: string; size: string; price: number; available: number;
};

const LINES_SQL = `
  SELECT v.sku, bl.quantity AS qty, p.id AS product_id, p.slug, p.name, b.name AS brand, c.slug AS category,
         ${SHAPES_SQL} AS shape, v.colour, v.colour_hex AS hex, v.size,
         cp.amount_pence AS price, coalesce(s.available, 0) AS available
    FROM basket k
    JOIN basket_line bl ON bl.basket_id = k.id
    JOIN variant v ON v.id = bl.variant_id
    JOIN product p ON p.id = v.product_id
    JOIN brand b ON b.id = p.brand_id
    JOIN product_category pc ON pc.product_id = p.id AND pc.is_primary
    JOIN category c ON c.id = pc.category_id
    JOIN current_price cp ON cp.variant_id = v.id
    LEFT JOIN available_stock s ON s.variant_id = v.id
   WHERE k.basket_ref = $1 AND k.status = 'open'
   ORDER BY bl.added_at, v.sku`;

function toLine(r: LineRow): BasketLine {
  return {
    sku: r.sku, qty: r.qty, productId: Number(r.product_id), slug: r.slug, name: r.name, brand: r.brand,
    category: r.category, shape: r.shape, colour: r.colour, hex: r.hex, size: r.size, price: r.price,
    available: r.available,
  };
}

export async function readBasket(ref: string | undefined): Promise<BasketLine[]> {
  if (!validRef(ref)) return [];
  return (await query<LineRow>(LINES_SQL, [ref])).map(toLine);
}

export async function readBasketTx(c: PoolClient, ref: string): Promise<BasketLine[]> {
  return (await c.query<LineRow>(LINES_SQL, [ref])).rows.map(toLine);
}

export class BasketError extends Error {}

/**
 * Sets a line's quantity (0 removes it), creating the basket on first use.
 * Stock is checked against available_stock; it is only reserved at checkout.
 * Returns the basket ref to keep in the cookie.
 */
export async function setLine(ref: string | undefined, sku: string, qty: number, mode: "add" | "set"): Promise<string> {
  return tx(async (c) => {
    let basketId: string | undefined;
    let basketRef = validRef(ref) ? ref : undefined;
    if (basketRef) {
      const r = await c.query<{ id: string }>(
        `SELECT id FROM basket WHERE basket_ref = $1 AND status = 'open' FOR UPDATE`, [basketRef]);
      basketId = r.rows[0]?.id;
    }
    if (!basketId) {
      if (qty <= 0) return basketRef ?? "";
      const r = await c.query<{ id: string; basket_ref: string }>(
        `INSERT INTO basket DEFAULT VALUES RETURNING id, basket_ref`);
      basketId = r.rows[0].id;
      basketRef = r.rows[0].basket_ref;
    }
    const v = await c.query<{ id: string; available: number; current: number | null }>(
      `SELECT v.id, coalesce(s.available, 0) AS available,
              (SELECT quantity FROM basket_line WHERE basket_id = $2 AND variant_id = v.id) AS current
         FROM variant v LEFT JOIN available_stock s ON s.variant_id = v.id
        WHERE v.sku = $1 AND v.status = 'live'`, [sku, basketId]);
    if (!v.rows.length) throw new BasketError("That product is no longer available.");
    const { id: variantId, available, current } = v.rows[0];
    const next = mode === "add" ? (current ?? 0) + qty : qty;
    if (next <= 0) {
      await c.query(`DELETE FROM basket_line WHERE basket_id = $1 AND variant_id = $2`, [basketId, variantId]);
    } else {
      if (next > available) throw new BasketError(available ? `Only ${available} left in this size.` : "Out of stock.");
      if (next > MAX_LINE_QTY) throw new BasketError(`You can buy up to ${MAX_LINE_QTY} of one item.`);
      await c.query(
        `INSERT INTO basket_line (basket_id, variant_id, quantity) VALUES ($1, $2, $3)
         ON CONFLICT (basket_id, variant_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [basketId, variantId, next]);
    }
    await c.query(`UPDATE basket SET updated_at = now() WHERE id = $1`, [basketId]);
    return basketRef!;
  });
}
