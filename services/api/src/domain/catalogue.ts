import { query } from "../platform/db";

/** Live stock for one product: the dynamic island on a cached product page. */
export async function getStock(slug: string): Promise<Record<string, number>> {
  const rows = await query<{ sku: string; available: number }>(
    `SELECT v.sku, coalesce(s.available, 0) AS available
       FROM variant v JOIN product p ON p.id = v.product_id
       LEFT JOIN available_stock s ON s.variant_id = v.id
      WHERE p.slug = $1 AND v.status = 'live'`, [slug]);
  return Object.fromEntries(rows.map((r) => [r.sku, r.available]));
}

export async function health(): Promise<{ products: number; migration: string }> {
  const [db] = await query<{ products: number; migration: string }>(
    `SELECT (SELECT count(*)::int FROM product WHERE status = 'live') AS products,
            (SELECT max(version) FROM schema_migration) AS migration`);
  return db;
}
