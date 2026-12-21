#!/usr/bin/env python3
"""Generates seed/out/grow.sql: the 4,900 products that take Konnex to 5,000.

    python3 seed/grow.py [--out seed/out]

Unlike seed.sql, which empties every table first, grow.sql only adds. It runs
in one transaction, inserts products, variants, prices and stock that are not
there yet, and never updates or deletes an existing product, price, stock
level, order or customer. Running it twice changes nothing the second time.

Same code, same output. Once a stage has been loaded, treat the numbering as
fixed: change konnex_seed/range.py only by adding a new batch with new IDs.
"""
import argparse
import os
import random
import sys
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from konnex_seed import catalogue  # noqa: E402
from konnex_seed import range as rg  # noqa: E402
from konnex_seed import reference as ref  # noqa: E402
from konnex_seed.sqlout import PgArray, Tables  # noqa: E402

FIRST_ID = 101  # 1 to 100 are the original demo products
PRICE_START = datetime(2026, 9, 1, tzinfo=ref.UTC)
SALE_START = datetime(2026, 11, 20, tzinfo=ref.UTC)
GENDER_LABEL = {"mens": "Men's", "womens": "Women's", "kids": "Kids'"}


def slugify(s):
    out = "".join(ch if ch.isalnum() else "-" for ch in s.lower().replace("'", "").replace(":", "-").replace(",", ""))
    return "-".join(w for w in out.split("-") if w)


def pick(rng, weights):
    names = list(weights)
    return rng.choices(names, [weights[n] for n in names])[0]


def price_pence(rng, lo, hi, factor):
    """Skewed towards the lower end, ending in .00, .95 or .99."""
    pounds = lo + (hi - lo) * rng.betavariate(1.6, 3.2) * factor
    pounds = max(2, round(pounds / 5) * 5 if pounds >= 40 else round(pounds))
    return pounds * 100 - rng.choice([0, 0, 1, 5])


def specs_for(rng, slug, kind, ptype):
    out = {}
    if kind in ("shell", "warm", "mid", "legs", "top", "base"):
        out["Weight"] = f"{rng.randint(12, 68) * 10} g"
    if kind == "shell":
        out["Hydrostatic head"] = f"{rng.choice([10000, 15000, 20000, 28000])} mm"
    if slug in ("insulated-jackets", "parkas", "sleeping-bags") or (kind == "warm" and "Down" in ptype):
        out["Fill"] = f"{rng.choice([600, 650, 700, 800])} fill-power down" if "Down" in ptype else "Recycled synthetic"
    if kind in ("feet", "run"):
        out["Weight (pair)"] = f"{rng.randint(42, 150) * 10} g"
        out["Upper"] = rng.choice(["Suede and mesh", "Full-grain leather", "Recycled synthetic", "Engineered mesh"])
    if slug == "running-shoes":
        out["Heel drop"] = f"{rng.choice([0, 4, 6, 8, 10])} mm"
    if slug == "tents":
        out["Weight"] = f"{rng.uniform(1.1, 9.5):.1f} kg"
        out["Flysheet"] = f"{rng.choice([3000, 4000, 5000])} mm HH"
    if slug == "sleeping-bags":
        out["Comfort rating"] = f"{rng.choice([-12, -5, -2, 0, 2, 5, 8])} °C"
    if kind == "carry" and slug != "travel-accessories":
        out["Weight"] = f"{rng.uniform(0.2, 2.6):.1f} kg"
    if kind == "eyes":
        out["Lens category"] = str(rng.choice([1, 2, 3, 3, 4]))
    if kind == "map":
        out["Scale"] = ptype.split(" ")[0] if ptype.startswith("1:") else "Route maps at 1:25,000"
    if kind == "drink":
        out["Material"] = rng.choice(["Stainless steel", "Tritan", "Recycled aluminium"])
    return out


def build_leaf(slug, spec, used):
    count, activities, segments, sizes, (cmin, cmax), (lo, hi), genders, kind, types = spec
    rng = random.Random(f"konnex-range-{slug}")
    segs = set(segments.split())
    makers = {b: w for b, (w, _f, makes) in rg.BRANDS.items() if segs & set(makes.split())}
    taglines, features = rg.COPY[kind]
    products = []
    while len(products) < count:
        brand = pick(rng, makers)
        ptype = rng.choice(types)
        gender = "unisex"
        if genders == "g":
            gender = pick(rng, {"mens": 46, "womens": 47, "kids": 7})
        model = rng.choice(rg.MAP_AREAS) if kind == "map" else rng.choice(rg.PREFIXES) + rng.choice(rg.SUFFIXES)
        label = f"{GENDER_LABEL[gender]} " if gender in GENDER_LABEL else ""
        name = f"{brand} {model} {label}{ptype}"
        pslug = slugify(name)
        if pslug in used:
            continue
        used.add(pslug)

        factor = rg.BRANDS[brand][1] * (0.6 if gender == "kids" else 1)
        was, price = None, price_pence(rng, *rg.TYPE_PRICE.get(ptype, (lo, hi)), factor)
        if rng.random() < 0.24:
            cut = int(price * rng.choice([0.6, 0.7, 0.75, 0.8, 0.85])) // 100 * 100 + 99
            if cut < price:
                was, price = price, cut

        n_colours = rng.randint(cmin, cmax)
        weights = {c: rg.COLOUR_WEIGHT.get(c, 1) for c in rg.COLOURS}
        colours = []
        while len(colours) < n_colours:
            colours.append(pick(rng, weights))
            weights.pop(colours[-1])
        size_list = rg.SIZES[sizes]
        if isinstance(size_list, dict):
            size_list = size_list[gender]
        variants = []
        for c in colours:
            for s in size_list:
                r = rng.random()
                stock = 0 if r < 0.08 else rng.randint(1, 3) if r < 0.2 else rng.randint(4, 40)
                variants.append((c, s, stock))
        tagline = rng.choice(taglines)
        products.append({
            "slug": pslug, "name": name, "brand": brand, "category": slug, "gender": gender,
            "tagline": tagline, "description": tagline + " " + ". ".join(rng.sample(features, min(4, len(features)))) + ".",
            "is_new": rng.random() < 0.08, "rating": round(min(5.0, max(2.8, rng.gauss(4.3, 0.35))), 1),
            "review_count": int(rng.paretovariate(1.1) * 4) % 900 + 1,
            "activities": activities.split(), "price": price, "was": was,
            "specs": specs_for(rng, slug, kind, ptype), "variants": variants,
        })
    return products


def build_range():
    used = {p["slug"] for p in catalogue.build_products()}
    products = [p for slug, spec in rg.LEAVES.items() for p in build_leaf(slug, spec, used)]
    # Mixed order, so "new in" and number order do not run category by category.
    random.Random("konnex-range-order").shuffle(products)
    for i, p in enumerate(products, FIRST_ID):
        p["id"] = i
    return products


def keywords(slug):
    """The category path in words, so search finds a product by what it is."""
    names = {s: (name, parent) for s, name, parent, _shape in rg.TREE}
    words = []
    while slug:
        name, slug = names[slug]
        words.append(name)
    return " ".join(words)


def tables(products):
    t = Tables()
    for i, (slug, name, parent, shape) in enumerate(rg.TREE, 1):
        t.add("g_category", {"slug": slug, "name": name, "parent": parent, "shape": shape, "sort_order": i})
    for name in rg.BRANDS:
        t.add("g_brand", {"slug": slugify(name), "name": name})
    rng = random.Random("konnex-range-channels")
    for p in products:
        t.add("g_product", {
            "id": p["id"], "slug": p["slug"], "name": p["name"], "brand": slugify(p["brand"]), "category": p["category"], "gender": p["gender"],
            "tagline": p["tagline"], "description": p["description"], "is_new": p["is_new"], "rating": p["rating"], "review_count": p["review_count"],
            "activities": PgArray(p["activities"]), "keywords": keywords(p["category"]), "price": p["price"], "was": p["was"],
            "created_at": PRICE_START + timedelta(days=75 if p["is_new"] else 0),
            "ebay_id": str(rng.randint(10**11, 10**12 - 1)) if rng.random() < 0.25 else None,
            "tiktok_id": str(rng.randint(10**18, 10**19 - 1)) if rng.random() < 0.15 else None,
        })
        for k, v in p["specs"].items():
            t.add("g_attribute", {"product_id": p["id"], "code": slugify(k), "name": k, "value": v})
        for j, (colour, size, stock) in enumerate(p["variants"], 1):
            hexa, family = rg.COLOURS[colour]
            t.add("g_variant", {"product_id": p["id"], "n": j, "sku": f"KX{p['id']:04d}-{j:02d}", "colour": colour, "colour_hex": hexa,
                                "colour_family": family, "size": size, "stock": stock})
    return t


TEMP_TABLES = """
CREATE TEMP TABLE g_category (slug text, name text, parent text, shape text, sort_order int) ON COMMIT DROP;
CREATE TEMP TABLE g_brand (slug text, name text) ON COMMIT DROP;
CREATE TEMP TABLE g_product (id bigint PRIMARY KEY, slug text, name text, brand text, category text, gender text, tagline text, description text,
  is_new boolean, rating numeric, review_count int, activities text[], keywords text, price int, was int, created_at timestamptz, ebay_id text, tiktok_id text) ON COMMIT DROP;
CREATE TEMP TABLE g_attribute (product_id bigint, code text, name text, value text) ON COMMIT DROP;
CREATE TEMP TABLE g_variant (product_id bigint, n int, sku text, colour text, colour_hex text, colour_family text, size text, stock int) ON COMMIT DROP;
"""

LOAD = """
-- Stop before writing anything if a product number or slug already belongs to something else.
DO $$
DECLARE bad text;
BEGIN
  SELECT p.slug INTO bad FROM product p JOIN g_product g ON (g.id = p.id) <> (g.slug = p.slug) LIMIT 1;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'product % clashes with the new range; nothing was loaded', bad; END IF;
  IF NOT EXISTS (SELECT 1 FROM warehouse WHERE code = 'DC1') THEN RAISE EXCEPTION 'load the base seed first'; END IF;
END $$;

-- The category tree: add what is missing, then set every category's place in it.
INSERT INTO category (slug, name, shape, sort_order) SELECT slug, name, shape, sort_order FROM g_category ON CONFLICT (slug) DO NOTHING;
UPDATE category c SET name = g.name, shape = g.shape, sort_order = g.sort_order, parent_id = parent.id
  FROM g_category g LEFT JOIN category parent ON parent.slug = g.parent WHERE g.slug = c.slug;
INSERT INTO brand (slug, name) SELECT slug, name FROM g_brand ON CONFLICT DO NOTHING;
INSERT INTO attribute (code, name) SELECT DISTINCT ON (code) code, name FROM g_attribute g
 WHERE NOT EXISTS (SELECT 1 FROM attribute a WHERE a.name = g.name) ORDER BY code, name ON CONFLICT DO NOTHING;

-- Everything below is for products this run adds. A product that is already there is left exactly as it is.
CREATE TEMP TABLE g_new ON COMMIT DROP AS SELECT g.id FROM g_product g WHERE NOT EXISTS (SELECT 1 FROM product p WHERE p.id = g.id);
ANALYZE g_new; ANALYZE g_product; ANALYZE g_variant;

INSERT INTO product (id, brand_id, slug, name, gender, tagline, description, status, is_new, rating, review_count, activities, keywords, created_at, updated_at)
OVERRIDING SYSTEM VALUE
SELECT g.id, b.id, g.slug, g.name, g.gender, g.tagline, g.description, 'live', g.is_new, g.rating, g.review_count, g.activities, g.keywords, g.created_at, g.created_at
  FROM g_product g JOIN g_new USING (id) JOIN brand b ON b.slug = g.brand ORDER BY g.id;
INSERT INTO product_category (product_id, category_id, is_primary)
SELECT g.id, c.id, true FROM g_product g JOIN g_new USING (id) JOIN category c ON c.slug = g.category;
INSERT INTO product_attribute (product_id, attribute_id, value)
SELECT g.product_id, a.id, g.value FROM g_attribute g JOIN g_new n ON n.id = g.product_id JOIN attribute a ON a.name = g.name;
INSERT INTO variant (product_id, sku, colour, colour_hex, colour_family, size, status)
SELECT g.product_id, g.sku, g.colour, g.colour_hex, g.colour_family, g.size, 'live' FROM g_variant g JOIN g_new n ON n.id = g.product_id ORDER BY g.product_id, g.n;
INSERT INTO product_image (product_id, colour, s3_key, alt_text, sort_order)
SELECT v.product_id, v.colour, 'products/' || p.slug || '/' || lower(replace(v.colour, ' ', '-')) || '.webp', p.name || ' in ' || v.colour,
       (row_number() OVER (PARTITION BY v.product_id ORDER BY min(v.n)))::int - 1
  FROM g_variant v JOIN g_new n ON n.id = v.product_id JOIN g_product p ON p.id = v.product_id GROUP BY v.product_id, v.colour, p.slug, p.name;

INSERT INTO price (variant_id, amount_pence, was_pence, valid_from, valid_to)
SELECT v.id, g.was, NULL, g.created_at, '{sale}' FROM g_product g JOIN g_new USING (id) JOIN variant v ON v.product_id = g.id WHERE g.was IS NOT NULL;
INSERT INTO price (variant_id, amount_pence, was_pence, valid_from)
SELECT v.id, g.price, g.was, CASE WHEN g.was IS NULL THEN g.created_at ELSE '{sale}' END
  FROM g_product g JOIN g_new USING (id) JOIN variant v ON v.product_id = g.id;

INSERT INTO stock_movement (variant_id, warehouse_id, quantity, reason, reference, occurred_at)
SELECT v.id, w.id, g.stock, 'receipt', 'PO-RANGE-2026-12', p.created_at
  FROM g_variant g JOIN g_new n ON n.id = g.product_id JOIN g_product p ON p.id = g.product_id JOIN variant v ON v.sku = g.sku JOIN warehouse w ON w.code = 'DC1'
 WHERE g.stock > 0;
INSERT INTO stock_level (variant_id, warehouse_id, on_hand)
SELECT v.id, w.id, g.stock FROM g_variant g JOIN g_new n ON n.id = g.product_id JOIN variant v ON v.sku = g.sku JOIN warehouse w ON w.code = 'DC1';

INSERT INTO channel_listing (channel_id, product_id, external_id, status, last_synced_at)
SELECT c.id, g.id, CASE c.code WHEN 'ebay' THEN g.ebay_id WHEN 'tiktok_shop' THEN g.tiktok_id WHEN 'meta_catalogue' THEN 'KX' || lpad(g.id::text, 4, '0') || '-01' END,
       'active', now()
  FROM g_product g JOIN g_new USING (id) CROSS JOIN channel c
 WHERE c.code IN ('web', 'meta_catalogue', 'partner_api') OR (c.code = 'ebay' AND g.ebay_id IS NOT NULL) OR (c.code = 'tiktok_shop' AND g.tiktok_id IS NOT NULL);

SELECT setval(pg_get_serial_sequence('konnex.product', 'id'), (SELECT max(id) FROM product));
-- The outbox relay (every 5 minutes) turns this into a storefront cache refresh.
INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
SELECT 'product', 'range', 'product.changed', json_build_object('slug', 'range', 'added', count(*)) FROM g_new HAVING count(*) > 0;
""".replace("{sale}", SALE_START.strftime("%Y-%m-%d %H:%M:%S+00"))


def write_sql(t, path):
    with open(path, "w", encoding="utf-8") as f:
        f.write("-- Generated by seed/grow.py. Adds invented products; changes no existing product, order or customer.\n")
        f.write("\\set ON_ERROR_STOP on\nBEGIN;\nSET LOCAL search_path = konnex, public;\n")
        f.write(TEMP_TABLES)
        t.write_copies(f)
        f.write(LOAD)
        f.write("COMMIT;\nANALYZE;\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "out"))
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    t = tables(build_range())
    write_sql(t, os.path.join(args.out, "grow.sql"))
    print(t.summary())


if __name__ == "__main__":
    main()
