import { query } from "../platform/db";

/** Lowercase word tokens, safe to splice into a tsquery. */
export function tokens(q: string): string[] {
  return (q.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((t) => t.length > 1).slice(0, 8);
}

/** Prefix match on every word, so "waterp jack" still finds waterproof jackets. */
export const toTsQuery = (toks: string[]) => toks.map((t) => `${t}:*`).join(" & ");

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
 * "Did you mean" for a search that matched nothing: each word swapped for the
 * closest one in the catalogue, or null when nothing is close. PostgreSQL's
 * tsvector and pg_trgm do the work; no OpenSearch at this catalogue size.
 */
export async function correctTokens(toks: string[]): Promise<string[] | null> {
  const fixed = await Promise.all(toks.map(async (t) => (await correct(t)) ?? t));
  return fixed.join(" ") === toks.join(" ") ? null : fixed;
}
