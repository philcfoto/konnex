// Shapes shared by server and client code. Money is always integer pence.

export type Variant = {
  id: number;
  sku: string;
  colour: string;
  hex: string;
  size: string;
  inStock: boolean; // snapshot from the cached catalogue; live stock comes from /api/stock
};

export type Product = {
  id: number;
  slug: string;
  name: string;
  brand: string;
  category: string;
  categoryName: string;
  shape: string;
  gender: "Men's" | "Women's" | null;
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

export type Category = { slug: string; name: string; shape: string };

export type Catalogue = { categories: Category[]; products: Product[] };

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
