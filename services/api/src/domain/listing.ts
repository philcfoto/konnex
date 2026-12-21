import type { Facet, Listing, ListingQuery, Nav, Product, ProductDetailView, ProductSummary, Variant } from "@konnex/commerce/types";
import { query } from "../platform/db";
import { featuresFrom } from "./features";
import { correctTokens, toTsQuery, tokens } from "./search";

export const LISTING_PAGE_SIZE = 48;

const GENDER: Record<string, Product["gender"]> = { mens: "Men's", womens: "Women's", kids: "Kids'", unisex: null };
const GENDER_CODE: Record<string, string> = { "Men's": "mens", "Women's": "womens", "Kids'": "kids", Unisex: "unisex" };

/** Popular products first: rating, weighted by how many people left one. */
const POPULARITY = "(coalesce(p.rating, 0) * ln(p.review_count + 2))";

const ORDER: Record<ListingQuery["sort"], string> = {
  featured: "rank DESC, popularity DESC, id",
  new: "is_new DESC, id DESC",
  "price-asc": "price, id",
  "price-desc": "price DESC, id",
  rating: "rating DESC, review_count DESC, id",
};

/** The category tree with live product counts, the brands and the activities: everything the menus need. */
export async function getNav(): Promise<Nav> {
  const [categories, brands, activities, genders] = await Promise.all([
    query<{ slug: string; name: string; shape: string; parent: string | null; products: number }>(`
      WITH RECURSIVE up AS (
        SELECT pc.category_id AS id, pc.product_id FROM product_category pc JOIN product p ON p.id = pc.product_id
         WHERE pc.is_primary AND p.status = 'live'
        UNION ALL
        SELECT c.parent_id, up.product_id FROM up JOIN category c ON c.id = up.id WHERE c.parent_id IS NOT NULL)
      SELECT c.slug, c.name, c.shape, parent.slug AS parent, n.products
        FROM category c
        JOIN (SELECT id, count(*)::int AS products FROM up GROUP BY id) n ON n.id = c.id
        LEFT JOIN category parent ON parent.id = c.parent_id
       ORDER BY c.sort_order, c.id`),
    query<{ slug: string; name: string; products: number }>(`
      SELECT b.slug, b.name, count(*)::int AS products FROM brand b JOIN product p ON p.brand_id = b.id AND p.status = 'live'
       GROUP BY b.id ORDER BY b.name`),
    query<{ value: string; count: number }>(`
      SELECT a AS value, count(*)::int AS count FROM product p, unnest(p.activities) a WHERE p.status = 'live' GROUP BY a ORDER BY count(*) DESC, a`),
    query<{ value: string; count: number }>(`SELECT gender AS value, count(*)::int AS count FROM product WHERE status = 'live' AND gender IN ('mens', 'womens', 'kids') GROUP BY 1`),
  ]);
  return { categories, brands, activities, genders: genders.map((g) => ({ ...g, value: GENDER[g.value]! })) };
}

type Row = {
  total: number;
  scope: number;
  max_price: number | null;
  products: (Omit<ProductSummary, "gender"> & { gender: string | null })[] | null;
  brands: Facet[] | null;
  genders: Facet[] | null;
  sizes: Facet[] | null;
  colours: Facet[] | null;
  activities: Facet[] | null;
  categories: Facet[] | null;
};

/**
 * One page of products plus the filter options, in one query. Each filter
 * group's counts apply every other filter but not its own, so choosing one
 * brand still shows how many products the others have.
 */
async function run(q: ListingQuery, tsq: string | null): Promise<Row> {
  const [row] = await query<Row>(
    `
    WITH RECURSIVE cat AS (
      SELECT id FROM category WHERE slug = $1
      UNION ALL SELECT c.id FROM category c JOIN cat ON c.parent_id = cat.id),
    b AS MATERIALIZED (
      SELECT p.id, p.slug, p.name, br.name AS brand, c.slug AS category, c.name AS category_name, c.shape,
             coalesce(p.gender, 'unisex') AS gender, p.is_new, coalesce(p.rating, 0) AS rating, p.review_count, p.activities,
             ${POPULARITY} AS popularity,
             CASE WHEN $2::text IS NULL THEN 0 ELSE ts_rank(p.search_vector, to_tsquery('english', $2)) END AS rank,
             (cardinality($3::text[]) = 0 OR br.name = ANY($3)) AS f_brand,
             (cardinality($4::text[]) = 0 OR coalesce(p.gender, 'unisex') = ANY($4)) AS f_gender,
             (cardinality($5::text[]) = 0 OR p.activities && $5) AS f_activity
        FROM product p
        JOIN brand br ON br.id = p.brand_id
        JOIN product_category pc ON pc.product_id = p.id AND pc.is_primary
        JOIN category c ON c.id = pc.category_id
       WHERE p.status = 'live'
         AND ($1::text IS NULL OR c.id IN (SELECT id FROM cat))
         AND ($12::text IS NULL OR br.slug = $12)
         AND ($2::text IS NULL OR p.search_vector @@ to_tsquery('english', $2))),
    v AS MATERIALIZED (
      SELECT v.id, v.product_id, v.sku, v.colour, v.colour_hex AS hex, coalesce(v.colour_family, v.colour) AS family, v.size,
             pr.amount_pence AS price, pr.was_pence AS was,
             (cardinality($6::text[]) = 0 OR v.size = ANY($6)) AS f_size,
             (cardinality($7::text[]) = 0 OR v.colour_family = ANY($7) OR v.colour = ANY($7)) AS f_colour,
             (NOT $8::boolean OR EXISTS (SELECT 1 FROM stock_level s WHERE s.variant_id = v.id AND s.on_hand > s.reserved)) AS f_stock
        FROM b JOIN variant v ON v.product_id = b.id AND v.status = 'live'
        JOIN price pr ON pr.variant_id = v.id AND pr.valid_to IS NULL),
    pv AS (
      SELECT product_id, min(price) AS price, (array_agg(was ORDER BY price, id))[1] AS was,
             bool_or(f_size AND f_colour AND f_stock) AS f_variant
        FROM v GROUP BY product_id),
    x AS MATERIALIZED (
      SELECT b.*, pv.price, pv.was, pv.f_variant,
             ($9::int IS NULL OR pv.price <= $9) AND (NOT $10::boolean OR pv.was IS NOT NULL) AS f_price
        FROM b JOIN pv ON pv.product_id = b.id),
    m AS MATERIALIZED (SELECT * FROM x WHERE f_brand AND f_gender AND f_activity AND f_price AND f_variant),
    pages AS (SELECT least($11::int, greatest(1, ceil(count(*) / ${LISTING_PAGE_SIZE}.0)::int)) AS page FROM m),
    top AS (
      SELECT m.*, row_number() OVER (ORDER BY ${ORDER[q.sort]}) AS pos FROM m
       ORDER BY pos LIMIT ${LISTING_PAGE_SIZE} OFFSET (SELECT (page - 1) * ${LISTING_PAGE_SIZE} FROM pages)),
    vx AS (SELECT v.*, x.f_brand AND x.f_gender AND x.f_activity AND x.f_price AS f_product FROM v JOIN x ON x.id = v.product_id)
    SELECT (SELECT count(*)::int FROM m) AS total,
           (SELECT count(*)::int FROM x) AS scope,
           (SELECT max(price) FROM x) AS max_price,
           (SELECT json_agg(json_build_object(
                     'id', t.id, 'slug', t.slug, 'name', t.name, 'brand', t.brand, 'category', t.category, 'categoryName', t.category_name,
                     'shape', t.shape, 'gender', t.gender, 'price', t.price, 'was', t.was, 'rating', t.rating, 'isNew', t.is_new,
                     'sku', (SELECT v.sku FROM variant v WHERE v.product_id = t.id AND v.status = 'live' ORDER BY v.id LIMIT 1),
                     'colours', (SELECT json_agg(json_build_object('colour', k.colour, 'hex', k.hex, 'family', k.family) ORDER BY k.first)
                                   FROM (SELECT v.colour, v.colour_hex AS hex, coalesce(v.colour_family, v.colour) AS family, min(v.id) AS first
                                           FROM variant v WHERE v.product_id = t.id AND v.status = 'live' GROUP BY 1, 2, 3) k)) ORDER BY t.pos)
              FROM top t) AS products,
           (SELECT json_agg(f ORDER BY f.value) FROM (SELECT brand AS value, count(*)::int AS count FROM x
              WHERE f_gender AND f_activity AND f_price AND f_variant GROUP BY 1) f) AS brands,
           (SELECT json_agg(f ORDER BY f.value) FROM (SELECT gender AS value, count(*)::int AS count FROM x
              WHERE f_brand AND f_activity AND f_price AND f_variant GROUP BY 1) f) AS genders,
           (SELECT json_agg(f ORDER BY f.value) FROM (SELECT a AS value, count(*)::int AS count FROM x, unnest(x.activities) a
              WHERE f_brand AND f_gender AND f_price AND f_variant GROUP BY 1) f) AS activities,
           (SELECT json_agg(f ORDER BY f.value) FROM (SELECT category AS value, count(*)::int AS count FROM m GROUP BY 1) f) AS categories,
           (SELECT json_agg(f) FROM (SELECT size AS value, count(DISTINCT product_id)::int AS count FROM vx
              WHERE f_product AND f_colour AND f_stock GROUP BY 1) f) AS sizes,
           (SELECT json_agg(f ORDER BY f.value) FROM (SELECT family AS value, count(DISTINCT product_id)::int AS count FROM vx
              WHERE f_product AND f_size AND f_stock GROUP BY 1) f) AS colours`,
    [
      q.category, tsq, q.brand, q.gender.map((g) => GENDER_CODE[g] ?? g), q.activity, q.size, q.colour,
      q.stock, q.max === null ? null : q.max * 100, q.sale, q.page, q.brandSlug,
    ],
  );
  return row;
}

export async function listProducts(q: ListingQuery): Promise<Listing> {
  let corrected: string | null = null;
  let tsq: string | null = null;
  if (q.q !== null) {
    const toks = tokens(q.q);
    if (!toks.length) return { products: [], total: 0, page: 1, pages: 1, corrected: null, facets: { brands: [], genders: [], sizes: [], colours: [], activities: [], categories: [], maxPrice: 0 } };
    tsq = toTsQuery(toks);
  }
  let row = await run(q, tsq);
  // Typo correction only when the words match nothing at all, not when filters hide the matches.
  if (q.q !== null && row.scope === 0) {
    const fixed = await correctTokens(tokens(q.q));
    if (fixed) {
      const second = await run(q, toTsQuery(fixed));
      if (second.scope) [row, corrected] = [second, fixed.join(" ")];
    }
  }
  const pages = Math.max(1, Math.ceil(row.total / LISTING_PAGE_SIZE));
  return {
    products: (row.products ?? []).map((p) => ({ ...p, rating: Number(p.rating), gender: GENDER[p.gender ?? "unisex"] ?? null })),
    total: row.total,
    page: Math.min(q.page, pages),
    pages,
    corrected,
    facets: {
      brands: row.brands ?? [],
      genders: (row.genders ?? []).map((g) => ({ ...g, value: GENDER[g.value] ?? "Unisex" })),
      sizes: row.sizes ?? [],
      colours: row.colours ?? [],
      activities: row.activities ?? [],
      categories: row.categories ?? [],
      maxPrice: Math.ceil((row.max_price ?? 0) / 100),
    },
  };
}

type DetailRow = {
  id: string; slug: string; name: string; brand: string; brand_slug: string; category: string; category_name: string; shape: string;
  gender: string | null; tagline: string | null; description: string | null; is_new: boolean; rating: string | null; review_count: number;
  specs: Record<string, string> | null;
  variants: (Omit<Variant, "inStock"> & { price: number; was: number | null; available: number })[] | null;
  path: { slug: string; name: string }[];
};

/** One product page: the product, its place in the category tree and eight similar products. */
export async function getProductView(slug: string): Promise<ProductDetailView | null> {
  const [r] = await query<DetailRow>(
    `SELECT p.id, p.slug, p.name, b.name AS brand, b.slug AS brand_slug, c.slug AS category, c.name AS category_name, c.shape,
            p.gender, p.tagline, p.description, p.is_new, p.rating, p.review_count,
            (SELECT json_object_agg(a.name, pa.value ORDER BY a.id)
               FROM product_attribute pa JOIN attribute a ON a.id = pa.attribute_id WHERE pa.product_id = p.id) AS specs,
            (SELECT json_agg(json_build_object('id', v.id, 'sku', v.sku, 'colour', v.colour, 'hex', v.colour_hex, 'size', v.size,
                      'price', cp.amount_pence, 'was', cp.was_pence, 'available', s.available) ORDER BY v.id)
               FROM variant v JOIN current_price cp ON cp.variant_id = v.id JOIN available_stock s ON s.variant_id = v.id
              WHERE v.product_id = p.id AND v.status = 'live') AS variants,
            (WITH RECURSIVE up AS (
               SELECT id, parent_id, slug, name, 1 AS depth FROM category WHERE id = c.id
               UNION ALL SELECT k.id, k.parent_id, k.slug, k.name, up.depth + 1 FROM category k JOIN up ON k.id = up.parent_id)
             SELECT json_agg(json_build_object('slug', slug, 'name', name) ORDER BY depth DESC) FROM up) AS path
       FROM product p
       JOIN brand b ON b.id = p.brand_id
       JOIN product_category pc ON pc.product_id = p.id AND pc.is_primary
       JOIN category c ON c.id = pc.category_id
      WHERE p.slug = $1 AND p.status = 'live'`,
    [slug],
  );
  if (!r?.variants?.length) return null;
  const tagline = r.tagline ?? "";
  const cheapest = r.variants.reduce((a, b) => (b.price < a.price ? b : a));
  const product: Product = {
    id: Number(r.id), slug: r.slug, name: r.name, brand: r.brand, category: r.category, categoryName: r.category_name, shape: r.shape,
    gender: GENDER[r.gender ?? "unisex"] ?? null, tagline, features: featuresFrom(tagline, r.description ?? ""), specs: r.specs ?? {},
    price: cheapest.price, was: cheapest.was, rating: Number(r.rating ?? 0), reviews: r.review_count, isNew: r.is_new,
    variants: r.variants.map((v) => ({ id: v.id, sku: v.sku, colour: v.colour, hex: v.hex, size: v.size, inStock: v.available > 0 })),
  };
  const related = await query<Omit<ProductSummary, "id" | "gender"> & { id: string; gender: string | null }>(
    `SELECT p.id, p.slug, p.name, b.name AS brand, c.slug AS category, c.name AS "categoryName", c.shape, p.gender,
            coalesce(p.rating, 0)::float AS rating, p.is_new AS "isNew", x.price, x.was, x.sku, x.colours
       FROM (SELECT p.* FROM product p JOIN product_category pc ON pc.product_id = p.id AND pc.is_primary
              WHERE p.status = 'live' AND p.id <> $1 AND pc.category_id = (SELECT category_id FROM product_category WHERE product_id = $1 AND is_primary)
                AND EXISTS (SELECT 1 FROM variant v WHERE v.product_id = p.id AND v.status = 'live')
              ORDER BY (p.gender IS NOT DISTINCT FROM $2) DESC, ${POPULARITY} DESC, p.id LIMIT 8) p
       JOIN brand b ON b.id = p.brand_id
       JOIN product_category pc ON pc.product_id = p.id AND pc.is_primary JOIN category c ON c.id = pc.category_id
       JOIN LATERAL (
         SELECT min(k.price)::int AS price, (array_agg(k.was ORDER BY k.price, k.first))[1] AS was, (array_agg(k.sku ORDER BY k.first))[1] AS sku,
                json_agg(json_build_object('colour', k.colour, 'hex', k.hex, 'family', k.family) ORDER BY k.first) AS colours
           FROM (SELECT v.colour, v.colour_hex AS hex, coalesce(v.colour_family, v.colour) AS family, min(v.id) AS first, min(v.sku) AS sku,
                        min(cp.amount_pence) AS price, min(cp.was_pence) AS was
                   FROM variant v JOIN current_price cp ON cp.variant_id = v.id WHERE v.product_id = p.id AND v.status = 'live' GROUP BY 1, 2, 3) k
       ) x ON x.price IS NOT NULL
      ORDER BY (p.gender IS NOT DISTINCT FROM $2) DESC, ${POPULARITY} DESC, p.id`,
    [product.id, r.gender],
  );
  return {
    product,
    brandSlug: r.brand_slug,
    path: r.path,
    related: related.map((p) => ({ ...p, id: Number(p.id), gender: GENDER[p.gender ?? "unisex"] ?? null })),
  };
}

/** The most popular products, prerendered when the storefront builds; the rest render on first visit. */
export async function popularSlugs(limit: number): Promise<string[]> {
  const rows = await query<{ slug: string }>(
    `SELECT p.slug FROM product p WHERE p.status = 'live' ORDER BY ${POPULARITY} DESC, p.id LIMIT $1`, [limit]);
  return rows.map((r) => r.slug);
}
