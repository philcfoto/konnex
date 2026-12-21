import type { Metadata } from "next";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { Listing } from "@/components/Listing";
import { SearchPageBox } from "@/components/SearchPageBox";
import { getCatalogue } from "@/lib/catalogue";
import { readFilters, readPage } from "@/lib/filters";
import { searchProducts } from "@/lib/search";

export const metadata: Metadata = { title: "Search" };

async function Results({ searchParams }: PageProps<"/search">) {
  const sp = await searchParams;
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q)?.trim().slice(0, 80) ?? "";
  const f = readFilters(sp);
  const [{ products }, result] = await Promise.all([getCatalogue(), searchProducts(q)]);
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  const base = result.slugs.map((s) => bySlug.get(s)).filter((p) => !!p);
  return (
    <>
      <SearchPageBox key={q} q={q} />
      <Listing
        title={q ? `Results for “${q}”` : "Search"}
        base={base}
        f={f}
        page={readPage(sp)}
        basePath="/search"
        q={q}
        listId="search_results"
        listName="Search results"
        corrected={result.corrected}
        emptyText={q ? "Nothing matched. Try another word, or browse a category." : "Type to search the catalogue."}
      />
    </>
  );
}

export default function SearchPage(props: PageProps<"/search">) {
  return (
    <>
      <ArchInfo
        route="/search?q="
        mode="dynamic"
        data="PostgreSQL full text (tsvector, GIN index) with prefix matching; pg_trgm similarity for “did you mean”"
        cache="Not cached: every query hits the database"
        why="Search runs in PostgreSQL rather than OpenSearch: at this catalogue size a GIN index answers in milliseconds and saves a cluster that would cost more than the rest of the stack."
      />
      <Suspense fallback={<SearchPageBox q="" />}>
        <Results {...props} />
      </Suspense>
    </>
  );
}
