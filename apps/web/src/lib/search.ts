import "server-only";
import { query } from "./db";

export type SearchResult = { slugs: string[]; corrected: string | null; engine: string };

/** Lowercase word tokens, safe to splice into a tsquery. */
export function tokens(q: string): string[] {
  return (q.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((t) => t.length > 1).slice(0, 8);
}

async function fullText(toks: string[]): Promise<string[]> {
  if (!toks.length) return [];
  // Prefix match on every word, so "waterp jack" still finds waterproof jackets.
  const tsq = toks.map((t) => `${t}:*`).join(" & ");
  const rows = await query<{ slug: string }>(
    `SELECT p.slug
       FROM product p
      WHERE p.status = 'live' AND p.search_vector @@ to_tsquery('english', $1)
      ORDER BY ts_rank(p.search_vector, to_tsquery('english', $1)) DESC, p.review_count DESC
      LIMIT 100`,
    [tsq],
  );
  return rows.map((r) => r.slug);
}

/** Closest vocabulary word by trigram similarity (pg_trgm), for typos. */
async function correct(word: string): Promise<string | null> {
  const rows = await query<{ word: string }>(
    `SELECT word FROM ts_stat($$SELECT to_tsvector('simple', name || ' ' || coalesce(tagline, '')) FROM konnex.product WHERE status = 'live'$$)
      WHERE similarity(word, $1) > 0.25
      ORDER BY similarity(word, $1) DESC, nentry DESC
      LIMIT 1`,
    [word],
  );
  return rows[0]?.word ?? null;
}

/**
 * PostgreSQL search, as in the blueprint: tsvector full text first, then
 * pg_trgm "did you mean" when nothing matches. No OpenSearch needed at
 * this catalogue size.
 */
export async function searchProducts(q: string): Promise<SearchResult> {
  const toks = tokens(q);
  if (!toks.length) return { slugs: [], corrected: null, engine: "none" };
  const hits = await fullText(toks);
  if (hits.length) return { slugs: hits, corrected: null, engine: "tsvector" };

  const fixed = await Promise.all(toks.map(async (t) => (await correct(t)) ?? t));
  if (fixed.join(" ") === toks.join(" ")) return { slugs: [], corrected: null, engine: "tsvector" };
  const second = await fullText(fixed);
  return { slugs: second, corrected: second.length ? fixed.join(" ") : null, engine: "pg_trgm" };
}
