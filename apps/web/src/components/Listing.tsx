import Link from "next/link";
import { itemFromSummary } from "@/lib/analytics";
import { getListing, getNav } from "@/lib/catalogue";
import { childCategories, readFilters, readPage, toQuery } from "@/lib/filters";
import type { ListingQuery } from "@/lib/types";
import { FilterBar } from "./Filters";
import { ListTracker } from "./ListTracker";
import { Pagination } from "./Pagination";
import { ProductCard } from "./ProductCard";

/**
 * One page of products for a category, brand, search or the whole shop. The
 * scope comes from the route, the filters and page from the URL; PostgreSQL
 * does the filtering, sorting and counting.
 */
export async function Listing({
  title, scope = {}, sp, basePath, q, listId, listName, emptyText,
}: {
  title: string; scope?: Partial<Pick<ListingQuery, "category" | "brandSlug">>; sp: Record<string, string | string[] | undefined>; basePath: string;
  q?: string; listId: string; listName: string; emptyText?: string;
}) {
  const f = readFilters(sp);
  const [list, nav] = await Promise.all([
    getListing({ category: null, brandSlug: null, ...scope, q: q ?? null, ...f, page: readPage(sp) }),
    getNav(),
  ]);
  const start = (list.page - 1) * 48;
  // Card indexes count within the page; the tracked position counts from the start of the list.
  const items = list.products.map((p, i) => itemFromSummary(p, { index: start + i, item_list_id: listId, item_list_name: listName }));
  // Category links keep who and what it is for, and drop filters that may not apply there.
  const keep = toQuery({ ...f, brand: [], size: [], colour: [], max: null, stock: false, sort: "featured" });
  const children = q === undefined && !scope.brandSlug ? childCategories(nav.categories, list.facets.categories, scope.category ?? null) : [];
  return (
    <>
      <div className="list-head">
        <h1>{title}</h1>
        <span className="meta">{list.total.toLocaleString("en-GB")} {list.total === 1 ? "product" : "products"}</span>
      </div>
      {list.corrected && (
        <div className="didyoumean">No exact matches. Showing results for <strong>{list.corrected}</strong>.</div>
      )}
      {children.length > 1 && (
        <nav className="subcats" aria-label="Narrow by category">
          {children.map((c) => <Link key={c.slug} href={`/c/${c.slug}${keep}`}>{c.name} <span>{c.count.toLocaleString("en-GB")}</span></Link>)}
        </nav>
      )}
      <FilterBar f={f} facets={list.facets} basePath={basePath} q={q} hideBrands={!!scope.brandSlug}>
        {list.products.length ? (
          <ListTracker listId={listId} listName={listName} items={items}>
            <div className="grid">
              {list.products.map((p, i) => <ProductCard key={p.id} p={p} colour={f.colour[0]} index={i} />)}
            </div>
            <Pagination page={list.page} pages={list.pages} f={f} basePath={basePath} q={q} />
          </ListTracker>
        ) : (
          <div className="empty">{emptyText ?? "No products match. Try removing a filter."}</div>
        )}
      </FilterBar>
    </>
  );
}
