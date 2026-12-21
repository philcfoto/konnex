import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { api } from "./api";
import type { Catalogue, Category, Product } from "./types";

/**
 * The whole live catalogue in one call to the API: at 1,500 products it is
 * about 2 MB, small enough to hold in the cache and filter in memory.
 * Tagged so a sale (the notify function calls /api/revalidate) or a price
 * change can refresh it.
 */
export async function getCatalogue(): Promise<Catalogue> {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");
  return api<Catalogue>("/catalogue");
}

export async function getProduct(slug: string): Promise<Product | null> {
  const { products } = await getCatalogue();
  return products.find((p) => p.slug === slug) ?? null;
}

export async function getCategory(slug: string): Promise<Category | null> {
  const { categories } = await getCatalogue();
  return categories.find((c) => c.slug === slug) ?? null;
}
