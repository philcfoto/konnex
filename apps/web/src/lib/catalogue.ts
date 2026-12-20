import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { query } from "./db";
import { featuresFrom } from "./features";
import type { Catalogue, Category, Product } from "./types";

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
 * The whole live catalogue in one query: 100 products and ~836 variants is
 * small enough to hold in the cache and filter in memory. Tagged so an
 * order or price change can revalidate it.
 */
export async function getCatalogue(): Promise<Catalogue> {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");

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
              LEFT JOIN available_stock s ON s.variant_id = v.id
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

export async function getProduct(slug: string): Promise<Product | null> {
  const { products } = await getCatalogue();
  return products.find((p) => p.slug === slug) ?? null;
}

export async function getCategory(slug: string): Promise<Category | null> {
  const { categories } = await getCatalogue();
  return categories.find((c) => c.slug === slug) ?? null;
}
