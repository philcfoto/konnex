// Shapes shared by server and client code. Money is always integer pence.

export type Variant = {
  id: number;
  sku: string;
  colour: string;
  hex: string;
  size: string;
  inStock: boolean; // snapshot from the cached catalogue; live stock comes from /api/stock
};

export type Gender = "Men's" | "Women's" | "Kids'";

export type Product = {
  id: number;
  slug: string;
  name: string;
  brand: string;
  category: string;
  categoryName: string;
  shape: string;
  gender: Gender | null;
  tagline: string;
  features: string[];
  specs: Record<string, string>;
  price: number;
  was: number | null;
  rating: number;
  reviews: number;
  isNew: boolean;
  variants: Variant[];
};

/** What a product card needs; listings send this instead of whole products. */
export type ProductSummary = Pick<Product, "id" | "slug" | "name" | "brand" | "category" | "categoryName" | "shape" | "gender" | "price" | "was" | "rating" | "isNew"> & {
  /** First variant's SKU, the item_id for list analytics. */
  sku: string;
  colours: { colour: string; hex: string; family: string }[];
};

export type Category = { slug: string; name: string; shape: string; parent: string | null; products: number };

export type Brand = { slug: string; name: string; products: number };

export type Facet = { value: string; count: number };

export type Nav = { categories: Category[]; brands: Brand[]; activities: Facet[]; genders: Facet[] };

export type Sort = "featured" | "new" | "price-asc" | "price-desc" | "rating";

/** What to list: a scope (category, brand page, search words) and the shopper's filters. */
export type ListingQuery = {
  category: string | null;
  brandSlug: string | null;
  q: string | null;
  brand: string[];
  gender: string[];
  activity: string[];
  size: string[];
  /** Colour families, or a brand's own colour name. */
  colour: string[];
  max: number | null; // pounds
  stock: boolean;
  sale: boolean;
  sort: Sort;
  page: number;
};

export type Facets = {
  brands: Facet[];
  genders: Facet[];
  sizes: Facet[];
  colours: Facet[];
  activities: Facet[];
  /** Leaf categories among the matches. */
  categories: Facet[];
  maxPrice: number; // pounds
};

export type Listing = { products: ProductSummary[]; total: number; page: number; pages: number; corrected: string | null; facets: Facets };

export type ProductDetailView = { product: Product; brandSlug: string; path: { slug: string; name: string }[]; related: ProductSummary[] };

export type BasketLine = {
  sku: string;
  qty: number;
  productId: number;
  slug: string;
  name: string;
  brand: string;
  category: string;
  shape: string;
  colour: string;
  hex: string;
  size: string;
  price: number;
  available: number;
};

export type Totals = {
  subtotal: number;
  discount: number;
  net: number;
  delivery: number;
  total: number;
  vat: number;
};

export type Shipping = "standard" | "next_day";

export type ShipTo = { name: string; line1: string; line2: string | null; town: string; postcode: string; service: Shipping };

export type OrderLineView = {
  sku: string; name: string; qty: number; unit: number; total: number;
  colour: string; size: string; slug: string; hex: string; category: string; shape: string;
};

export type OrderView = {
  orderNumber: string;
  status: string;
  placedAt: string;
  email: string;
  shipTo: ShipTo;
  subtotal: number; discount: number; delivery: number; total: number; vat: number;
  code: string | null;
  lines: OrderLineView[];
};

/** What the API returns when checkout creates an order. */
export type CheckoutResult = {
  mode: "stripe" | "simulated";
  orderNumber: string;
  /** Proves this browser placed the order; required to view or pay for it. */
  orderToken: string;
  totals: Totals;
  code: string | null;
  clientSecret: string | null;
};

export type IntegrationModes = {
  payments: "stripe" | "simulated";
  klaviyo: "live" | "stub";
  twilio: "live" | "stub";
  /** Phase 4: Salesforce CRM sync and Klaviyo profile sync (server side). */
  crm?: "salesforce" | "stub";
  marketingSync?: "klaviyo" | "stub";
  email: "ses" | "stub";
  events: "dynamodb" | "in-process";
};
