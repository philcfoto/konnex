"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { archLog, itemFromProduct, track } from "@/lib/analytics";
import { productArt } from "@/lib/art";
import { pounds } from "@/lib/money";
import { sizeRank, uniqueColours } from "@/lib/sizes";
import type { Product } from "@/lib/types";
import { Price, Stars } from "./bits";
import { useBasket } from "./Providers";

/**
 * The interactive half of the product page: colour and size pickers,
 * gallery, live stock and add to basket. The rest of the page is cached
 * HTML; stock is fetched live because it changes with every order.
 */
export function BuyBox({ p }: { p: Product }) {
  const { add } = useBasket();
  const cols = useMemo(() => uniqueColours(p.variants), [p]);
  const [colour, setColour] = useState(cols[0].colour);
  const [size, setSize] = useState<string | null>(null);
  const [stock, setStock] = useState<Record<string, number> | null>(null);
  const [img, setImg] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sizeHint, setSizeHint] = useState(false);
  const [added, setAdded] = useState(false);
  const single = p.variants.every((v) => v.size === "One size");

  useEffect(() => {
    const c = new URLSearchParams(location.search).get("colour");
    // The URL is only readable in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (c && cols.some((v) => v.colour === c)) setColour(c);
    track("view_item", { currency: "GBP", value: pounds(p.price), items: [itemFromProduct(p)] }, p.slug);
    fetch(`/api/stock/${p.slug}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { stock: Record<string, number> }) => {
        setStock(d.stock);
        archLog({ name: `GET /api/stock/${p.slug}`, detail: "Live stock from available_stock (on hand minus reserved)", dests: [{ name: "PostgreSQL", server: true }] });
      })
      .catch(() => setStock(null));
  }, [p, cols]);

  const avail = (sku: string) => (stock ? stock[sku] ?? 0 : p.variants.find((v) => v.sku === sku)?.inStock ? 99 : 0);
  const inColour = p.variants.filter((v) => v.colour === colour).sort((a, b) => sizeRank(a.size) - sizeRank(b.size));
  const variant = single ? inColour[0] : inColour.find((v) => v.size === size) ?? null;
  const anyInColour = inColour.some((v) => avail(v.sku) > 0);
  const hex = inColour[0]?.hex ?? cols[0].hex;

  function pickColour(c: string) {
    setColour(c);
    setImg(0);
    if (size && !p.variants.some((v) => v.colour === c && v.size === size && avail(v.sku) > 0)) setSize(null);
    history.replaceState(null, "", `/p/${p.slug}?colour=${encodeURIComponent(c)}`);
  }

  let msg = "", cls = "stockmsg";
  if (!variant) {
    if (!anyInColour) { msg = `Out of stock in ${colour}`; cls += " out"; }
  } else {
    const s = avail(variant.sku);
    if (s === 0) { msg = "Out of stock"; cls += " out"; }
    else if (stock && s <= 3) { msg = `Only ${s} left`; cls += " low"; }
    else if (stock) { msg = "In stock, ready to dispatch"; cls += " ok"; }
  }
  const disabled = busy || (variant ? avail(variant.sku) === 0 : !anyInColour);

  async function onAdd() {
    if (!variant) {
      document.getElementById("sizes")?.querySelector("button:not([disabled])")?.scrollIntoView({ block: "center" });
      setSizeHint(true);
      return;
    }
    setBusy(true);
    const ok = await add(variant.sku, 1, itemFromProduct(p, variant));
    setBusy(false);
    if (ok) setAdded(true);
  }
  return (
    <div className="pdp">
      <div>
        <div className="gallery" aria-label="Product images" onScroll={(e) => setImg(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
          {[0, 1, 2].map((i) => (
            <div key={i} className="art" role="img" aria-label={`${p.name} in ${colour}, view ${i + 1}`} dangerouslySetInnerHTML={{ __html: productArt(p.shape, hex, i) }} />
          ))}
        </div>
        <div className="gdots" aria-hidden="true">{[0, 1, 2].map((i) => <i key={i} className={i === img ? "on" : undefined} />)}</div>
        <div className="thumbs">
          {[0, 1, 2].map((i) => (
            <button
              key={i}
              type="button"
              aria-label={`Image ${i + 1}`}
              aria-current={i === img ? "true" : undefined}
              onClick={(e) => {
                setImg(i);
                const g = e.currentTarget.closest(".pdp")?.querySelector(".gallery");
                g?.scrollTo({ left: g.clientWidth * i, behavior: "smooth" });
              }}
              dangerouslySetInnerHTML={{ __html: productArt(p.shape, hex, i) }}
            />
          ))}
        </div>
      </div>
      <div className="buybox">
        <span style={{ fontSize: 13, color: "var(--soft)", textTransform: "uppercase", letterSpacing: ".06em" }}>{p.brand}</span>
        <h1>{p.name}</h1>
        <Stars rating={p.rating} /> <span style={{ fontSize: 13, color: "var(--soft)" }}>{p.reviews} reviews</span>
        <Price price={p.price} was={p.was} />
        <p className="tag">{p.tagline}</p>
        <div className="picker">
          <h4>Colour <span>{colour}</span></h4>
          <div className="swatches">
            {cols.map((v) => (
              <button key={v.colour} type="button" className="sw" style={{ background: v.hex }} aria-label={v.colour} aria-pressed={v.colour === colour} onClick={() => pickColour(v.colour)} />
            ))}
          </div>
        </div>
        {!single && (
          <div className="picker">
            <h4>Size <span style={sizeHint && !size ? { color: "var(--sale)" } : undefined}>{size ?? "Select a size"}</span></h4>
            <div className="sizes" id="sizes">
              {inColour.map((v) => {
                const out = avail(v.sku) === 0;
                return (
                  <button key={v.sku} type="button" className="size" aria-pressed={size === v.size} disabled={out}
                    aria-label={out ? `${v.size}, out of stock` : v.size} onClick={() => { setSize(v.size); setAdded(false); }}>
                    {v.size}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className={cls} aria-live="polite">{msg}</div>
        <div className="addbar">
          <Price price={p.price} was={p.was} />
          <button className="btn block" type="button" onClick={onAdd} disabled={disabled}>
            {variant && avail(variant.sku) === 0 ? "Out of stock" : !anyInColour ? "Out of stock" : busy ? "Adding…" : "Add to basket"}
          </button>
        </div>
        {added && (
          <p className="stockmsg ok" role="status">Added to your basket. <Link href="/basket">View basket</Link></p>
        )}
        <p className="channels-note">Also sold on Konnex&apos;s eBay and TikTok Shop stores. All channels share one stock pool.</p>
        <div className="details">
          <details open>
            <summary>Features</summary>
            <ul>{p.features.map((x) => <li key={x}>{x}</li>)}</ul>
          </details>
          {Object.keys(p.specs).length > 0 && (
            <details>
              <summary>Specifications</summary>
              <table className="specs"><tbody>
                {Object.entries(p.specs).map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}
                <tr><th>Product code</th><td>KX{String(p.id).padStart(4, "0")}</td></tr>
              </tbody></table>
            </details>
          )}
          <details>
            <summary>Delivery and returns</summary>
            <ul><li>Free UK standard delivery over £50, otherwise £4.95</li><li>Next-day delivery £7.95</li><li>Free returns within 30 days</li></ul>
          </details>
        </div>
      </div>
    </div>
  );
}
