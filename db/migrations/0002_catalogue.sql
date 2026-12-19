-- 0002_catalogue: brands, category tree, products, variants and prices.
SET search_path = konnex, public;

CREATE TABLE brand (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE category (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id   bigint REFERENCES category(id),
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  sort_order  int  NOT NULL DEFAULT 0,
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX category_parent_idx ON category(parent_id);

CREATE TABLE product (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  brand_id      bigint NOT NULL REFERENCES brand(id),
  slug          text NOT NULL UNIQUE,
  name          text NOT NULL,
  gender        text CHECK (gender IN ('mens', 'womens', 'unisex')),
  tagline       text,
  description   text,
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'archived')),
  is_new        boolean NOT NULL DEFAULT false,
  rating        numeric(2,1) CHECK (rating BETWEEN 0 AND 5),
  review_count  int NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  -- Full-text search: name weighted highest, then tagline and description.
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(tagline, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'C')
  ) STORED,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_search_idx ON product USING gin (search_vector);
-- Trigram index powers "did you mean" and typo-tolerant search.
CREATE INDEX product_name_trgm_idx ON product USING gin (name gin_trgm_ops);
CREATE INDEX product_brand_idx ON product(brand_id);
CREATE TRIGGER product_touch BEFORE UPDATE ON product
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE product_category (
  product_id  bigint NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  category_id bigint NOT NULL REFERENCES category(id),
  is_primary  boolean NOT NULL DEFAULT true,
  PRIMARY KEY (product_id, category_id)
);
CREATE INDEX product_category_cat_idx ON product_category(category_id);
CREATE UNIQUE INDEX product_category_one_primary ON product_category(product_id) WHERE is_primary;

CREATE TABLE attribute (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code  text NOT NULL UNIQUE,
  name  text NOT NULL
);

CREATE TABLE product_attribute (
  product_id    bigint NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  attribute_id  bigint NOT NULL REFERENCES attribute(id),
  value         text NOT NULL,
  PRIMARY KEY (product_id, attribute_id)
);

CREATE TABLE product_image (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  bigint NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  colour      text,                     -- null = applies to every colour
  s3_key      text NOT NULL,
  alt_text    text NOT NULL,
  sort_order  int NOT NULL DEFAULT 0
);
CREATE INDEX product_image_product_idx ON product_image(product_id);

CREATE TABLE variant (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  bigint NOT NULL REFERENCES product(id) ON DELETE CASCADE,
  sku         text NOT NULL UNIQUE,
  colour      text NOT NULL,
  colour_hex  text CHECK (colour_hex ~ '^#[0-9a-f]{6}$'),
  size        text NOT NULL,
  status      text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'archived')),
  UNIQUE (product_id, colour, size)
);
CREATE INDEX variant_product_idx ON variant(product_id);

-- Free-form options beyond colour and size (for example, "Length: Long").
CREATE TABLE variant_option (
  variant_id  bigint NOT NULL REFERENCES variant(id) ON DELETE CASCADE,
  name        text NOT NULL,
  value       text NOT NULL,
  PRIMARY KEY (variant_id, name)
);

-- Prices are dated so history is kept; one open price per variant.
CREATE TABLE price (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  variant_id    bigint NOT NULL REFERENCES variant(id) ON DELETE CASCADE,
  amount_pence  int NOT NULL CHECK (amount_pence > 0),
  was_pence     int CHECK (was_pence IS NULL OR was_pence > amount_pence),
  vat_rate_bp   int NOT NULL DEFAULT 2000 CHECK (vat_rate_bp BETWEEN 0 AND 10000), -- basis points: 2000 = 20%
  valid_from    timestamptz NOT NULL DEFAULT now(),
  valid_to      timestamptz,
  CHECK (valid_to IS NULL OR valid_to > valid_from)
);
CREATE UNIQUE INDEX price_one_open ON price(variant_id) WHERE valid_to IS NULL;

CREATE TABLE promotion (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE,
  name        text NOT NULL,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  CHECK (ends_at > starts_at)
);

CREATE TABLE promotion_rule (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  promotion_id    bigint NOT NULL REFERENCES promotion(id) ON DELETE CASCADE,
  category_id     bigint REFERENCES category(id),
  product_id      bigint REFERENCES product(id),
  percent_off     int CHECK (percent_off BETWEEN 1 AND 90),
  min_spend_pence int CHECK (min_spend_pence >= 0),
  CHECK (category_id IS NOT NULL OR product_id IS NOT NULL OR min_spend_pence IS NOT NULL)
);

-- Current sell price per variant, for the API and reports.
CREATE VIEW current_price AS
  SELECT variant_id, amount_pence, was_pence, vat_rate_bp
  FROM price WHERE valid_to IS NULL;
