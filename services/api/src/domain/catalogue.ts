import { query } from "../platform/db";
import { featuresFrom } from "./features";
import type { Catalogue, Category, Product } from "@konnex/commerce/types";

// The prototype's illustration shape for each leaf category.
const SHAPES: Record<string, string> = {
  "waterproof-jackets": "jacket",
  "insulated-jackets": "puffer",
  fleeces: "fleece",
  "walking-boots": "boot",
  "trail-shoes": "shoe",
  tents: "tent",
  "sleeping-bags": "bag",
  backpacks: "backpack",
  "camp-kitchen": "stove",
  "head-torches": "torch",
  snow: "goggles",
};

const GENDER: Record<string, Product["gender"]> = { mens: "Men's", womens: "Women's", unisex: null };

type Row = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  category: string;
  category_name: string;
  gender: string | null;
  tagline: string | null;
  description: string | null;
  is_new: boolean;
  rating: string | null;
  review_count: number;
  specs: Record<string, string> | null;
  variants: { id: number; sku: string; colour: string; hex: string; size: string; price: number; was: number | null; available: number }[];
};

/**
 * The whole live catalogue in one query: at 1,500 products it is about 2 MB.
 * Lambda responses stop at 6 MB, so past roughly 4,000 products the listings
 * need their own paged queries instead. The storefront caches it ('use cache', tag
 * 'catalogue') and prerenders every page from it, so this runs at build
 * time and on revalidation, not per visit.
 */
export async function getCatalogue(): Promise<Catalogue> {

  const cats = await query<{ slug: string; name: string }>(
    `SELECT slug, name FROM category WHERE parent_id IS NOT NULL ORDER BY sort_order, id`,
  );
  const rows = await query<Row>(`
    SELECT p.id, p.slug, p.name, b.name AS brand, c.slug AS category, c.name AS category_name,
           p.gender, p.tagline, p.description, p.is_new, p.rating, p.review_count,
           (SELECT json_object_agg(a.name, pa.value ORDER BY a.id)
              FROM product_attribute pa JOIN attribute a ON a.id = pa.attribute_id
             WHERE pa.product_id = p.id) AS specs,
           (SELECT json_agg(json_build_object(
                     'id', v.id, 'sku', v.sku, 'colour', v.colour, 'hex', v.colour_hex, 'size', v.size,
                     'price', cp.amount_pence, 'was', cp.was_pence,
                     'available', coalesce(s.available, 0)) ORDER BY v.id)
              FROM variant v
              JOIN current_price cp ON cp.variant_id = v.id
              -- Not the available_stock view: inside this per-product subquery
              -- Postgres would total the whole stock table once per product.
              LEFT JOIN LATERAL (
                SELECT sum(sl.on_hand - sl.reserved)::int AS available
                  FROM stock_level sl WHERE sl.variant_id = v.id) s ON true
             WHERE v.product_id = p.id AND v.status = 'live') AS variants
      FROM product p
      JOIN brand b ON b.id = p.brand_id
      JOIN product_category pc ON pc.product_id = p.id AND pc.is_primary
      JOIN category c ON c.id = pc.category_id
     WHERE p.status = 'live'
     ORDER BY p.id`);

  const categories: Category[] = cats.map((c) => ({ ...c, shape: SHAPES[c.slug] ?? "jacket" }));
  const products: Product[] = rows
    .filter((r) => r.variants && r.variants.length)
    .map((r) => {
      const tagline = r.tagline ?? "";
      const cheapest = r.variants.reduce((a, b) => (b.price < a.price ? b : a));
      return {
        id: Number(r.id),
        slug: r.slug,
        name: r.name,
        brand: r.brand,
        category: r.category,
        categoryName: r.category_name,
        shape: SHAPES[r.category] ?? "jacket",
        gender: GENDER[r.gender ?? "unisex"] ?? null,
        tagline,
        features: featuresFrom(tagline, r.description ?? ""),
        specs: r.specs ?? {},
        price: cheapest.price,
        was: cheapest.was,
        rating: Number(r.rating ?? 0),
        reviews: r.review_count,
        isNew: r.is_new,
        variants: r.variants.map((v) => ({
          id: v.id,
          sku: v.sku,
          colour: v.colour,
          hex: v.hex,
          size: v.size,
          inStock: v.available > 0,
        })),
      };
    });
  return { categories, products };
}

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
