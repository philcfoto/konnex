-- 0018_catalogue_scale: what a catalogue of thousands of products needs.
-- Structure only; the products themselves come from seed/grow.py.
SET search_path = konnex, public;

-- The illustration for a category's products (was three copies of a slug map in code).
ALTER TABLE category ADD COLUMN shape text NOT NULL DEFAULT 'jacket';
UPDATE category SET shape = m.shape FROM (VALUES
  ('insulated-jackets', 'puffer'), ('fleeces', 'fleece'), ('footwear', 'boot'), ('walking-boots', 'boot'), ('trail-shoes', 'shoe'),
  ('camping', 'tent'), ('tents', 'tent'), ('sleeping-bags', 'bag'), ('camp-kitchen', 'stove'), ('packs', 'backpack'), ('backpacks', 'backpack'),
  ('accessories', 'torch'), ('head-torches', 'torch'), ('ski-snow', 'goggles'), ('snow', 'goggles')) AS m(slug, shape)
WHERE m.slug = category.slug;

ALTER TABLE product DROP CONSTRAINT product_gender_check;
ALTER TABLE product ADD CONSTRAINT product_gender_check CHECK (gender IN ('mens', 'womens', 'kids', 'unisex'));

-- Shop by activity: hiking, camping, running, snow, climbing, travel.
ALTER TABLE product ADD COLUMN activities text[] NOT NULL DEFAULT '{}';
UPDATE product p SET activities = m.a FROM product_category pc JOIN category c ON c.id = pc.category_id
  JOIN (VALUES
    ('waterproof-jackets', '{hiking}'::text[]), ('insulated-jackets', '{hiking,snow}'), ('fleeces', '{hiking,camping}'), ('walking-boots', '{hiking}'),
    ('trail-shoes', '{hiking,running}'), ('tents', '{camping}'), ('sleeping-bags', '{camping}'), ('camp-kitchen', '{camping}'),
    ('backpacks', '{hiking,travel}'), ('head-torches', '{camping,running}'), ('snow', '{snow}')) AS m(slug, a) ON m.slug = c.slug
 WHERE pc.product_id = p.id AND pc.is_primary;

-- Words a shopper would use that the product name leaves out: a "Rain Jacket"
-- should be found by "waterproof jacket". Filled with the category path.
ALTER TABLE product ADD COLUMN keywords text;
UPDATE product p SET keywords = concat_ws(' ', parent.name, c.name)
  FROM product_category pc JOIN category c ON c.id = pc.category_id LEFT JOIN category parent ON parent.id = c.parent_id
 WHERE pc.product_id = p.id AND pc.is_primary;
ALTER TABLE product DROP COLUMN search_vector;
ALTER TABLE product ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', coalesce(name, '')), 'A') ||
  setweight(to_tsvector('english', coalesce(tagline, '') || ' ' || coalesce(keywords, '')), 'B') ||
  setweight(to_tsvector('english', coalesce(description, '')), 'C')
) STORED;
CREATE INDEX product_search_idx ON product USING gin (search_vector);

-- Brands name colours freely; shoppers filter by a short list of families.
ALTER TABLE variant ADD COLUMN colour_family text;
UPDATE variant SET colour_family = m.family FROM (VALUES
  ('Moss', 'Green'), ('Slate', 'Grey'), ('Ember', 'Orange'), ('Midnight', 'Blue'), ('Glacier', 'Blue'), ('Ochre', 'Yellow'),
  ('Heather', 'Purple'), ('Black', 'Black'), ('Pine', 'Green'), ('Sand', 'Brown'), ('Lagoon', 'Blue'), ('Berry', 'Pink')) AS m(colour, family)
WHERE m.colour = variant.colour;

-- Same columns, same numbers. The old GROUP BY form added up every variant's
-- stock again for each product in a joined query, which is quadratic. Reading
-- stock per variant stays fast however large the catalogue is.
CREATE OR REPLACE VIEW available_stock AS
  SELECT v.id AS variant_id,
         coalesce((SELECT sum(s.on_hand - s.reserved) FROM stock_level s WHERE s.variant_id = v.id), 0)::int AS available
    FROM variant v;
