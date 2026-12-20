import { productArt } from "@/lib/art";

/** Decorative SVG; the product name next to it carries the meaning. */
export function ProductArt({ shape, hex, view = 0, className = "art" }: { shape: string; hex: string; view?: number; className?: string }) {
  return <div className={className} dangerouslySetInnerHTML={{ __html: productArt(shape, hex, view) }} />;
}
