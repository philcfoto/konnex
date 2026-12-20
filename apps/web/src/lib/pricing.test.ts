import { describe, expect, it } from "vitest";
import { computeTotals, deliveryFor, looksLikeWelcomeCode, normaliseCode, normalisePostcode, toE164, vatIncluded } from "./pricing";

describe("computeTotals", () => {
  it("charges £4.95 standard delivery under £50", () => {
    expect(computeTotals([{ price: 2500, qty: 1 }], 0)).toEqual({ subtotal: 2500, discount: 0, net: 2500, delivery: 495, total: 2995, vat: 499 });
  });

  it("makes standard delivery free from £50 after the discount", () => {
    expect(computeTotals([{ price: 5000, qty: 1 }], 0).delivery).toBe(0);
    // 10% off £55 leaves £49.50, so delivery is charged again.
    const t = computeTotals([{ price: 5500, qty: 1 }], 10);
    expect(t.discount).toBe(550);
    expect(t.delivery).toBe(495);
  });

  it("always charges £7.95 for next day", () => {
    expect(computeTotals([{ price: 20000, qty: 2 }], 0, "next_day").delivery).toBe(795);
  });

  it("keeps total = subtotal - discount + delivery (the orders CHECK constraint)", () => {
    for (const price of [999, 4999, 7899, 31099]) {
      for (const pct of [0, 10]) {
        const t = computeTotals([{ price, qty: 3 }], pct);
        expect(t.total).toBe(t.subtotal - t.discount + t.delivery);
      }
    }
  });

  it("charges nothing for an empty basket", () => {
    expect(deliveryFor(0, "next_day")).toBe(0);
  });
});

describe("helpers", () => {
  it("works out VAT inside a VAT-inclusive price", () => {
    expect(vatIncluded(12000)).toBe(2000);
  });
  it("recognises welcome codes", () => {
    expect(looksLikeWelcomeCode(normaliseCode(" konnex10-ab3d "))).toBe(true);
    expect(looksLikeWelcomeCode("KONNEX10-AB1D")).toBe(false); // 1 is not in the alphabet
  });
  it("normalises UK postcodes", () => {
    expect(normalisePostcode("la229ju")).toBe("LA22 9JU");
    expect(normalisePostcode("SW1A 1AA")).toBe("SW1A 1AA");
    expect(normalisePostcode("12345")).toBeNull();
  });
  it("turns UK mobiles into E.164", () => {
    expect(toE164("07700 900123")).toBe("+447700900123");
    expect(toE164("+447700900123")).toBe("+447700900123");
    expect(toE164("01234 567890")).toBeNull();
  });
});
