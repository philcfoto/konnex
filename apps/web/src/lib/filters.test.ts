import { describe, expect, it } from "vitest";
import { featuresFrom } from "./features";
import { applyFilters, facets, readFilters, sortProducts, toQuery } from "./filters";
import { sizeRank } from "./sizes";
import type { Product } from "./types";

const v = (sku: string, colour: string, size: string, inStock = true) => ({ id: 1, sku, colour, hex: "#22262a", size, inStock });
const product = (over: Partial<Product>): Product => ({
  id: 1, slug: "p", name: "P", brand: "Cairnline", category: "tents", categoryName: "Tents", shape: "tent",
  gender: null, tagline: "", features: [], specs: {}, price: 10000, was: null, rating: 4, reviews: 10, isNew: false,
  variants: [v("KX0001-01", "Moss", "One size")], ...over,
});

const list = [
  product({ id: 1, slug: "a", brand: "Cairnline", price: 5000, gender: "Men's", variants: [v("KX0001-01", "Moss", "M"), v("KX0001-02", "Moss", "L", false)] }),
  product({ id: 2, slug: "b", brand: "Northscar", price: 15000, was: 20000, isNew: true, rating: 4.8, gender: "Women's", variants: [v("KX0002-01", "Berry", "S")] }),
  product({ id: 3, slug: "c", brand: "Cairnline", price: 9000, rating: 3.5, variants: [v("KX0003-01", "Slate", "L", false)] }),
];

describe("filters", () => {
  it("reads repeated and single params from the URL", () => {
    const f = readFilters({ brand: ["Cairnline", "Northscar"], max: "100", sale: "1", sort: "rating" });
    expect(f).toMatchObject({ brand: ["Cairnline", "Northscar"], max: 100, sale: true, sort: "rating" });
    expect(readFilters({ sort: "nonsense" }).sort).toBe("featured");
  });

  it("round-trips through the query string", () => {
    const f = readFilters({ colour: "Moss", stock: "1" });
    expect(toQuery(f, { q: "jacket" })).toBe("?q=jacket&colour=Moss&stock=1");
  });

  it("filters by brand, price, sale, size and stock", () => {
    const base = readFilters({});
    expect(applyFilters(list, { ...base, brand: ["Cairnline"] }).map((p) => p.slug)).toEqual(["a", "c"]);
    expect(applyFilters(list, { ...base, max: 100 }).map((p) => p.slug)).toEqual(["a", "c"]);
    expect(applyFilters(list, { ...base, sale: true }).map((p) => p.slug)).toEqual(["b"]);
    // Size L in stock: only product a has an L, and it's out of stock.
    expect(applyFilters(list, { ...base, size: ["L"], stock: true })).toEqual([]);
    expect(applyFilters(list, { ...base, gender: ["Unisex"] }).map((p) => p.slug)).toEqual(["c"]);
  });

  it("sorts", () => {
    expect(sortProducts(list, "price-asc").map((p) => p.slug)).toEqual(["a", "c", "b"]);
    expect(sortProducts(list, "rating")[0].slug).toBe("b");
    expect(sortProducts(list, "new")[0].slug).toBe("b");
  });

  it("builds facets with sizes in shop order", () => {
    const fx = facets(list);
    expect(fx.sizes).toEqual(["S", "M", "L"]);
    expect(fx.maxPrice).toBe(150);
  });
});

describe("catalogue helpers", () => {
  it("orders letter sizes before shoe sizes", () => {
    expect(["UK 10", "XL", "UK 7", "S"].sort((a, b) => sizeRank(a) - sizeRank(b))).toEqual(["S", "XL", "UK 7", "UK 10"]);
  });
  it("splits the seed description back into features", () => {
    expect(featuresFrom("Built for hills.", "Built for hills. Drop-tail hem. Recycled face fabric.")).toEqual(["Drop-tail hem", "Recycled face fabric"]);
  });
});
