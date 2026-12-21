# 0013: The catalogue at 5,000 products

**Context.** ADR 0008 cached the whole catalogue as one object and filtered it
in the storefront. That suits 100 products. At 5,000 products and 44,820 SKUs
the object is 6.6 MB, over Lambda's 6 MB response limit, and a listing of
everything is several megabytes of HTML.

**Decision.** PostgreSQL does the filtering, sorting, counting and paging.

- `GET /products` returns one page of 48 summaries plus the filter counts, in
  one query. Each filter's counts apply every other filter but not its own.
- The storefront caches each answer under the `catalogue` tag, keyed by the
  query, so a price or stock change still refreshes everything at once.
- Menus come from `GET /catalogue/nav`, so they show only what the range holds.
- The build prerenders categories, brands and the 100 most popular products.
  Other products render on their first visit and are cached after that.
- The new range is added by an insert-only load (`seed/grow.py`), never by the
  seed that empties the tables. The API deploys first, then the storefront
  (its build waits for the API), and only then is the range loaded.

**Consequences.** Page size and build time no longer depend on the size of the
range. An uncommon mix of filters costs a database query on its first view
(under 0.2 s on a development machine). PostgreSQL still does the search, so
there is no OpenSearch bill. The old whole-catalogue routes remain for one
release so that the shop keeps working during the changeover; remove them next.
