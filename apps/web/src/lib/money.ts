const fmt = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

export function money(pence: number): string {
  return fmt.format(pence / 100);
}

/** GA4 wants major units. */
export function pounds(pence: number): number {
  return Math.round(pence) / 100;
}
