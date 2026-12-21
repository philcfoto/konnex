import { describe, expect, it } from "vitest";
import { childCategories, pageLinks, readFilters, readPage, sizeGroups, toQuery } from "./filters";
import { buildMenu } from "./menu";
import { sizeRank } from "./sizes";
import type { Category, Nav } from "./types";

const cat = (slug: string, parent: string | null): Category => ({ slug, parent, name: slug[0].toUpperCase() + slug.slice(1), shape: "jacket", products: 1 });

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
});

describe("catalogue helpers", () => {
  it("orders letter sizes before shoe sizes", () => {
    expect(["UK 10", "XL", "UK 7", "S"].sort((a, b) => sizeRank(a) - sizeRank(b))).toEqual(["S", "XL", "UK 7", "UK 10"]);
  });

  it("splits sizes into clothing, shoes and other, each in order", () => {
    const sizes = ["UK 10", "One size", "L", "Size 12", "UK 6.5", "S", "Size 8", "Kids 11"].map((value) => ({ value, count: 1 }));
    expect(sizeGroups(sizes).map((g) => [g.name, g.sizes.map((s) => s.value)])).toEqual([
      ["Clothing size", ["S", "L", "Size 8", "Size 12"]],
      ["Shoe size", ["Kids 11", "UK 6.5", "UK 10"]],
      ["Other sizes", ["One size"]],
    ]);
  });

  it("adds leaf counts up the category tree and hides empty branches", () => {
    const tree = [cat("clothing", null), cat("jackets", "clothing"), cat("waterproof", "jackets"), cat("down", "jackets"), cat("camping", null), cat("tents", "camping")];
    const leaves = [{ value: "waterproof", count: 3 }, { value: "down", count: 2 }];
    expect(childCategories(tree, leaves, null)).toEqual([{ slug: "clothing", name: "Clothing", count: 5 }]);
    expect(childCategories(tree, leaves, "jackets").map((c) => c.count)).toEqual([3, 2]);
  });
});

describe("paging", () => {
  it("reads the page from the URL and falls back to 1", () => {
    expect(readPage({ page: "3" })).toBe(3);
    for (const page of [undefined, "0", "-2", "x"]) expect(readPage({ page })).toBe(1);
  });

  it("links the first, last and neighbouring pages", () => {
    expect(pageLinks(1, 3)).toEqual([1, 2, 3]);
    expect(pageLinks(10, 32)).toEqual([1, null, 9, 10, 11, null, 32]);
  });
});

describe("menu", () => {
  const nav: Nav = {
    categories: [cat("clothing", null), cat("jackets", "clothing"), cat("waterproof", "jackets"), cat("camping", null), cat("tents", "camping")],
    brands: [], activities: [{ value: "hiking", count: 1 }], genders: [{ value: "Men's", count: 1 }],
  };

  it("lists only the people and kit the range holds", () => {
    expect(buildMenu(nav).map((m) => m.name)).toEqual(["Men", "Camping", "Activities", "Brands", "Sale"]);
  });

  it("keeps the gender when it links to a category", () => {
    expect(buildMenu(nav)[0].groups[0].links[0].href).toBe("/c/waterproof?gender=Men%27s");
  });
});
