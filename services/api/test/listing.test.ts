import type { Listing, Nav, ProductDetailView } from "@konnex/commerce/types";
import { afterAll, describe, expect, it } from "vitest";
import { closePool } from "../src/platform/db";
import { router } from "../src/platform/http";
import { dataRoutes } from "../src/routes/data";

// The page-by-page catalogue against the base seed (100 products).
describe.skipIf(!process.env.DATABASE_URL)("catalogue listings", () => {
  const route = router(dataRoutes);
  const get = async <T>(url: string) => {
    const u = new URL(url, "http://api");
    const r = await route({ method: "GET", path: u.pathname, params: {}, query: u.searchParams, headers: {}, body: null, claims: null });
    return { status: r.status, body: r.body as T };
  };
  const list = async (qs: string) => (await get<Listing>(`/products?${qs}`)).body;
  afterAll(() => closePool());

  it("returns the tree, brands and activities for the menus", async () => {
    const { body } = await get<Nav>("/catalogue/nav");
    expect(body.categories.find((c) => c.slug === "tents")).toMatchObject({ parent: "camping", shape: "tent" });
    // A parent counts everything below it.
    const under = (s: string) => body.categories.filter((c) => c.parent === s).reduce((n, c) => n + c.products, 0);
    expect(body.categories.find((c) => c.slug === "camping")!.products).toBe(under("camping"));
    expect(body.brands.length).toBeGreaterThan(0);
    expect(body.genders.map((g) => g.value).sort()).toEqual(["Men's", "Women's"]);
  });

  it("pages through every product once", async () => {
    const first = await list("page=1");
    const pages = [first];
    for (let p = 2; p <= first.pages; p++) pages.push(await list(`page=${p}`));
    const ids = pages.flatMap((p) => p.products.map((x) => x.id));
    expect(first.products).toHaveLength(48);
    expect(ids).toHaveLength(first.total);
    expect(new Set(ids).size).toBe(first.total);
  });

  it("covers a whole branch when asked for a parent category", async () => {
    const camping = await list("category=camping");
    expect(new Set(camping.facets.categories.map((c) => c.value))).toEqual(new Set(["tents", "sleeping-bags", "camp-kitchen"]));
    expect(camping.facets.categories.reduce((n, c) => n + c.count, 0)).toBe(camping.total);
  });

  it("gives filter counts that match what the filter returns", async () => {
    const all = await list("category=clothing&gender=Men%27s");
    for (const [key, facet] of [["brand", all.facets.brands], ["colour", all.facets.colours], ["size", all.facets.sizes]] as const) {
      const { value, count } = facet[0];
      expect((await list(`category=clothing&gender=Men%27s&${new URLSearchParams({ [key]: value })}`)).total).toBe(count);
    }
    // Counts for a filter ignore that filter, so a second choice can widen it.
    const [a, b] = all.facets.brands;
    const one = await list(`category=clothing&gender=Men%27s&${new URLSearchParams({ brand: a.value })}`);
    expect(one.facets.brands.find((x) => x.value === b.value)?.count).toBe(b.count);
  });

  it("sorts, limits price and finds sale items", async () => {
    const cheap = await list("sort=price-asc&max=100");
    const prices = cheap.products.map((p) => p.price);
    expect(prices).toEqual([...prices].sort((x, y) => x - y));
    expect(Math.max(...prices)).toBeLessThanOrEqual(10000);
    expect((await list("sale=1")).products.every((p) => p.was! > p.price)).toBe(true);
  });

  it("searches, and corrects a typo", async () => {
    const typo = await list("q=jakcet");
    expect(typo.corrected).toBe("jacket");
    expect(typo.total).toBeGreaterThan(0);
    expect((await list("q=zzzzqqqq")).total).toBe(0);
  });

  it("returns a product with its category path and related products", async () => {
    const { body } = await get<ProductDetailView>("/products/cairnline-aldermoor-3l-jacket");
    expect(body.product.variants[0].sku).toBe("KX0001-01");
    expect(body.path.map((c) => c.slug)).toEqual(["clothing", "waterproof-jackets"]);
    expect(body.related.length).toBeGreaterThan(0);
    expect(body.related.some((r) => r.id === body.product.id)).toBe(false);
    expect((await get("/products/not-a-product")).status).toBe(404);
  });
});
