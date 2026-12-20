"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SORTS, toQuery, type Filters, type Sort } from "@/lib/filters";
import { money } from "@/lib/money";

type Facets = { brands: string[]; genders: string[]; sizes: string[]; colours: [string, string][]; maxPrice: number };

function Panel({ f, facets, onChange }: { f: Filters; facets: Facets; onChange: (f: Filters) => void }) {
  const toggle = (k: "brand" | "gender" | "size" | "colour", v: string) =>
    onChange({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] });
  const opt = (k: "brand" | "gender" | "size", values: string[]) =>
    values.map((v) => (
      <button key={v} type="button" className="opt" aria-pressed={f[k].includes(v)} onClick={() => toggle(k, v)}>{v}</button>
    ));
  const [max, setMax] = useState(f.max ?? facets.maxPrice);
  return (
    <>
      {facets.genders.length > 1 && <div className="fgroup"><h4>Gender</h4><div className="opts">{opt("gender", facets.genders)}</div></div>}
      {facets.sizes.length > 1 && <div className="fgroup"><h4>Size</h4><div className="opts">{opt("size", facets.sizes)}</div></div>}
      <div className="fgroup">
        <h4>Colour</h4>
        <div className="opts">
          {facets.colours.map(([c, hex]) => (
            <button key={c} type="button" className="opt swatch" aria-pressed={f.colour.includes(c)} onClick={() => toggle("colour", c)}>
              <i style={{ background: hex }} />{c}
            </button>
          ))}
        </div>
      </div>
      <div className="fgroup"><h4>Brand</h4><div className="opts">{opt("brand", facets.brands)}</div></div>
      <div className="fgroup">
        <h4>Max price: <span>{money(max * 100)}</span></h4>
        <input
          className="range" type="range" min={10} max={facets.maxPrice} step={5} value={max} aria-label="Maximum price in pounds"
          onChange={(e) => setMax(Number(e.target.value))}
          onPointerUp={() => onChange({ ...f, max: max >= facets.maxPrice ? null : max })}
          onKeyUp={() => onChange({ ...f, max: max >= facets.maxPrice ? null : max })}
        />
      </div>
      <div className="fgroup">
        <label className="toggle"><input type="checkbox" checked={f.stock} onChange={(e) => onChange({ ...f, stock: e.target.checked })} /> In stock only</label>
        <label className="toggle"><input type="checkbox" checked={f.sale} onChange={(e) => onChange({ ...f, sale: e.target.checked })} /> On sale</label>
      </div>
    </>
  );
}

/** Filter sheet (mobile), sidebar (desktop), sort and active chips. State lives in the URL. */
export function FilterBar({ f, facets, basePath, q, children }: { f: Filters; facets: Facets; basePath: string; q?: string; children: React.ReactNode }) {
  const router = useRouter();
  const [sheet, setSheet] = useState(false);
  const [draft, setDraft] = useState(f);
  const go = (nf: Filters) => router.push(basePath + toQuery(nf, q ? { q } : {}), { scroll: false });

  useEffect(() => {
    if (!sheet) return;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSheet(false);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
    };
  }, [sheet]);

  const chips: { label: string; next: Filters }[] = [];
  (["gender", "size", "colour", "brand"] as const).forEach((k) =>
    f[k].forEach((v) => chips.push({ label: v, next: { ...f, [k]: f[k].filter((x) => x !== v) } })),
  );
  if (f.max) chips.push({ label: `Under ${money(f.max * 100)}`, next: { ...f, max: null } });
  if (f.stock) chips.push({ label: "In stock", next: { ...f, stock: false } });
  if (f.sale) chips.push({ label: "On sale", next: { ...f, sale: false } });
  const empty: Filters = { brand: [], gender: [], size: [], colour: [], max: null, stock: false, sale: false, sort: f.sort };

  return (
    <>
      <div className="toolbar">
        <button className="btn" type="button" onClick={() => { setDraft(f); setSheet(true); }}>
          Filter{chips.length ? ` (${chips.length})` : ""}
        </button>
        <label className="sr-only" htmlFor="sort">Sort</label>
        <select id="sort" value={f.sort} onChange={(e) => go({ ...f, sort: e.target.value as Sort })}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      {chips.length > 0 && (
        <div className="chips">
          {chips.map((c) => (
            <button key={c.label} className="chip" type="button" onClick={() => go(c.next)} aria-label={`Remove filter ${c.label}`}>{c.label} ✕</button>
          ))}
        </div>
      )}
      <div className="layout">
        <aside className="filters" aria-label="Filters">
          <Panel key={JSON.stringify(f)} f={f} facets={facets} onChange={go} />
        </aside>
        <div>{children}</div>
      </div>
      {sheet && (
        <>
          <div className="sheet-backdrop" onClick={() => setSheet(false)} />
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Filters">
            <div className="grab" />
            <h3 style={{ margin: "0 0 6px" }}>Filter</h3>
            <Panel key={JSON.stringify(draft)} f={draft} facets={facets} onChange={setDraft} />
            <div className="sheet-foot">
              <button className="btn ghost" type="button" onClick={() => { setSheet(false); go(empty); }}>Clear</button>
              <button className="btn block" type="button" onClick={() => { setSheet(false); go(draft); }}>Show results</button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
