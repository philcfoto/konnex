import { query } from "../platform/db";
import { featuresFrom } from "./features";
import { correctTokens, toTsQuery, tokens } from "./search";
import type { Product } from "@konnex/commerce/types";

const GENDER: Record<string, Product["gender"]> = { mens: "Men's", womens: "Women's", kids: "Kids'", unisex: null };

type Row = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  category: string;
  category_name: string;
  shape: string;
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
 * GET /catalogue and GET /search as the storefront called them before
 * listings were paged. Kept so the site already deployed keeps working while
 * a release rolls out; nothing in this repository calls them any more.
 */
export async function getCatalogue(): Promise<{ categories: { slug: string; name: string; shape: string }[]; products: Product[] }> {
  const cats = await query<{ slug: string; name: string; shape: string }>(
    `SELECT slug, name, shape FROM category c WHERE EXISTS (SELECT 1 FROM product_category pc WHERE pc.category_id = c.id) ORDER BY sort_order, id`,
  );
  const rows = await query<Row>(`
    SELECT p.id, p.slug, p.name, b.name AS brand, c.slug AS category, c.name AS category_name, c.shape,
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
              LEFT JOIN available_stock s ON s.variant_id = v.id
             WHERE v.product_id = p.id AND v.status = 'live') AS variants
      FROM product p
      JOIN brand b ON b.id = p.brand_id
      JOIN product_category pc ON pc.product_id = p.id AND pc.is_primary
      JOIN category c ON c.id = pc.category_id
     WHERE p.status = 'live'
     ORDER BY p.id`);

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
        shape: r.shape,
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
  return { categories: cats, products };
}

export async function searchSlugs(q: string): Promise<{ slugs: string[]; corrected: string | null; engine: string }> {
  const find = async (toks: string[]) =>
    (await query<{ slug: string }>(
      `SELECT slug FROM product WHERE status = 'live' AND search_vector @@ to_tsquery('english', $1)
        ORDER BY ts_rank(search_vector, to_tsquery('english', $1)) DESC, review_count DESC LIMIT 100`, [toTsQuery(toks)])).map((r) => r.slug);
  const toks = tokens(q);
  if (!toks.length) return { slugs: [], corrected: null, engine: "none" };
  const hits = await find(toks);
  const fixed = hits.length ? null : await correctTokens(toks);
  if (!fixed) return { slugs: hits, corrected: null, engine: "tsvector" };
  const second = await find(fixed);
  return { slugs: second, corrected: second.length ? fixed.join(" ") : null, engine: "pg_trgm" };
}
