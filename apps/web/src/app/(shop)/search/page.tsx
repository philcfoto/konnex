import type { Metadata } from "next";
import { Suspense } from "react";
import { ArchInfo } from "@/components/ArchInfo";
import { Listing } from "@/components/Listing";
import { SearchPageBox } from "@/components/SearchPageBox";

export const metadata: Metadata = { title: "Search" };

async function Results({ searchParams }: PageProps<"/search">) {
  const sp = await searchParams;
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q)?.trim().slice(0, 80) ?? "";
  return (
    <>
      <SearchPageBox key={q} q={q} />
      <Listing
        title={q ? `Results for “${q}”` : "Search"}
        sp={sp}
        basePath="/search"
        q={q}
        listId="search_results"
        listName="Search results"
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
        cache="Each search is cached under the catalogue tag, so a repeat is free and a price change refreshes it"
        why="Search runs in PostgreSQL rather than OpenSearch: at this catalogue size a GIN index answers in milliseconds and saves a cluster that would cost more than the rest of the stack."
      />
      <Suspense fallback={<SearchPageBox q="" />}>
        <Results {...props} />
      </Suspense>
    </>
  );
}
