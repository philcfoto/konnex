import "server-only";
import { api } from "./api";

export type SearchResult = { slugs: string[]; corrected: string | null; engine: string };

/**
 * PostgreSQL search behind the API: tsvector full text first, then pg_trgm
 * "did you mean" when nothing matches.
 */
export async function searchProducts(q: string): Promise<SearchResult> {
  if (!q.trim()) return { slugs: [], corrected: null, engine: "none" };
  return api<SearchResult>(`/search?q=${encodeURIComponent(q.slice(0, 100))}`);
}
