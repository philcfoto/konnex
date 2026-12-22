import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { api, ApiError } from "./api";
import type { Category, Listing, ListingQuery, Nav, ProductDetailView } from "./types";

// Every catalogue read is one small API call, cached under the "catalogue"
// tag so a sale (the notify function calls /api/revalidate) or a price change
// can refresh it. No call returns the whole catalogue: a listing is one page
// of 48 products, so pages cost the same at 5,000 products as at 100.

/**
 * The category tree, brands and activities behind the menus. On Amplify the
 * prerendered part of /c, /b and /p pages is fixed until the next deploy, and
 * it carries this result with it, so the tag does not refresh it there:
 * redeploy the storefront after adding categories or brands.
 */
export async function getNav(): Promise<Nav> {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");
  return api<Nav>("/catalogue/nav");
}

export const EVERYTHING: ListingQuery = {
  category: null, brandSlug: null, q: null, brand: [], gender: [], activity: [], size: [], colour: [],
  max: null, stock: false, sale: false, sort: "featured", page: 1,
};

/** One page of products with filter counts. The query is the cache key. */
export async function getListing(q: ListingQuery): Promise<Listing> {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");
  const p = new URLSearchParams();
  if (q.category) p.set("category", q.category);
  if (q.brandSlug) p.set("brandSlug", q.brandSlug);
  if (q.q !== null) p.set("q", q.q);
  (["brand", "gender", "activity", "size", "colour"] as const).forEach((k) => q[k].forEach((v) => p.append(k, v)));
  if (q.max) p.set("max", String(q.max));
  if (q.stock) p.set("stock", "1");
  if (q.sale) p.set("sale", "1");
  p.set("sort", q.sort);
  p.set("page", String(q.page));
  return api<Listing>(`/products?${p}`);
}

export async function getProductView(slug: string): Promise<ProductDetailView | null> {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");
  try {
    return await api<ProductDetailView>(`/products/${encodeURIComponent(slug)}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

/** The products worth building ahead of time; the rest render on their first visit. */
export async function getPopularSlugs(): Promise<string[]> {
  return (await api<{ slugs: string[] }>("/catalogue/popular")).slugs;
}

export async function getCategory(slug: string): Promise<Category | null> {
  return (await getNav()).categories.find((c) => c.slug === slug) ?? null;
}
