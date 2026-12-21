import { itemFromProduct } from "@/lib/analytics";
import { applyFilters, facets, paginate, sortProducts, type Filters } from "@/lib/filters";
import type { Product } from "@/lib/types";
import { FilterBar } from "./Filters";
import { ListTracker } from "./ListTracker";
import { Pagination } from "./Pagination";
import { ProductCard } from "./ProductCard";

export function Listing({
  title, base, f, page, basePath, q, listId, listName, corrected, emptyText,
}: {
  title: string; base: Product[]; f: Filters; page: number; basePath: string; q?: string; listId: string; listName: string;
  corrected?: string | null; emptyText?: string;
}) {
  const list = sortProducts(applyFilters(base, f), f.sort);
  const pg = paginate(list, page);
  // Card indexes count within the page; the tracked position counts from the start of the list.
  const items = pg.items.map((p, i) => itemFromProduct(p, null, 1, { index: pg.start + i, item_list_id: listId, item_list_name: listName }));
  return (
    <>
      <div className="list-head">
        <h1>{title}</h1>
        <span className="meta">{list.length} products</span>
      </div>
      {corrected && (
        <div className="didyoumean">No exact matches. Showing results for <strong>{corrected}</strong>.</div>
      )}
      <FilterBar f={f} facets={facets(base)} basePath={basePath} q={q}>
        {list.length ? (
          <ListTracker listId={listId} listName={listName} items={items}>
            <div className="grid">
              {pg.items.map((p, i) => <ProductCard key={p.id} p={p} colour={f.colour[0]} index={i} />)}
            </div>
            <Pagination page={pg.page} pages={pg.pages} f={f} basePath={basePath} q={q} />
          </ListTracker>
        ) : (
          <div className="empty">{emptyText ?? "No products match. Try removing a filter."}</div>
        )}
      </FilterBar>
    </>
  );
}
