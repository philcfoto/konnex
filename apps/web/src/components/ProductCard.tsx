import Link from "next/link";
import { uniqueColours } from "@/lib/sizes";
import type { Product } from "@/lib/types";
import { Price, Stars } from "./bits";
import { ProductArt } from "./ProductArt";

export function ProductCard({ p, colour, index }: { p: Product; colour?: string; index?: number }) {
  const cols = uniqueColours(p.variants);
  const show = cols.find((v) => v.colour === colour) ?? cols[0];
  return (
    <Link className="card" href={`/p/${p.slug}?colour=${encodeURIComponent(show.colour)}`} data-slug={p.slug} data-index={index}>
      {p.was ? <span className="badge">Sale</span> : p.isNew ? <span className="badge new">New</span> : null}
      <ProductArt shape={p.shape} hex={show.hex} />
      <div className="info">
        <span className="brand">{p.brand}</span>
        <span className="name">{p.name.replace(p.brand + " ", "")}</span>
        <Price price={p.price} was={p.was} />
        <Stars rating={p.rating} />
        {cols.length > 1 && (
          <div className="dots" aria-label={`${cols.length} colours`}>
            {cols.map((v) => (
              <i key={v.colour} style={{ background: v.hex }} title={v.colour} />
            ))}
          </div>
        )}
      </div>
    </Link>
  );
}
