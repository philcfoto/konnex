import Link from "next/link";
import { cacheLife } from "next/cache";
import { ArchInfo } from "@/components/ArchInfo";
import { HeroSignup } from "@/components/HeroSignup";
import { ListTracker } from "@/components/ListTracker";
import { ProductArt } from "@/components/ProductArt";
import { ProductCard } from "@/components/ProductCard";
import { itemFromSummary } from "@/lib/analytics";
import { EVERYTHING, getListing, getNav } from "@/lib/catalogue";
import type { ProductSummary } from "@/lib/types";

const TILES: [string, string][] = [
  ["waterproof-jackets", "#2f5d8a"], ["walking-boots", "#8a5a33"], ["insulated-jackets", "#c9542a"], ["tents", "#4f6b3a"],
  ["backpacks", "#1f7a80"], ["fleeces", "#8a6a8f"], ["sleeping-bags", "#9c2f4f"], ["camp-kitchen", "#4a5560"],
];

function Rail({ id, name, products }: { id: string; name: string; products: ProductSummary[] }) {
  const items = products.map((p, i) => itemFromSummary(p, { index: i, item_list_id: id, item_list_name: name }));
  return (
    <ListTracker listId={id} listName={name} items={items}>
      <div className="rail">
        {products.map((p, i) => <ProductCard key={p.id} p={p} index={i} />)}
      </div>
    </ListTracker>
  );
}

export default async function Home() {
  "use cache";
  cacheLife("hours");
  const [nav, newest, sale] = await Promise.all([getNav(), getListing({ ...EVERYTHING, sort: "new" }), getListing({ ...EVERYTHING, sale: true })]);
  const newIn = newest.products.filter((p) => p.isNew).slice(0, 8);
  const offers = sale.products.slice(0, 8);
  return (
    <>
      <ArchInfo
        route="/"
        mode="static"
        data="Three small catalogue reads from PostgreSQL, cached with 'use cache' (cacheLife hours, tag catalogue)"
        cache="Prerendered at build; revalidated when an order or price change calls revalidateTag('catalogue')"
        why="Nothing on the home page is personal, so it is prebuilt HTML served from the CDN. Most visits never touch Lambda or PostgreSQL. The basket count and sign-up forms are small client islands."
      />
      <section className="hero">
        <p className="kicker">Winter on the fells</p>
        <h1>Kit that keeps going when the weather doesn&apos;t</h1>
        <p>Waterproofs, warm layers and boots tested on British hills. Free UK delivery over £50.</p>
        <Link className="btn" href="/c/waterproof-jackets">Shop waterproofs</Link>
        <HeroSignup />
      </section>
      <div className="usps">
        <span>Free delivery over £50</span><span>30-day returns</span><span>Click and collect</span><span>Also on eBay and TikTok Shop</span>
      </div>
      <h2 className="section">Shop by category <Link href="/shop">See all</Link></h2>
      <div className="tiles">
        {TILES.map(([slug, hex]) => {
          const c = nav.categories.find((x) => x.slug === slug);
          return c && (
            <Link key={slug} className="tile" href={`/c/${slug}`}>
              <ProductArt shape={c.shape} hex={hex} view={2} />
              <span>{c.name}</span>
            </Link>
          );
        })}
      </div>
      <h2 className="section">New in <Link href="/shop?sort=new">See all</Link></h2>
      <Rail id="home_new" name="Home: new in" products={newIn} />
      <h2 className="section">Offers <Link href="/shop?sale=1">See all</Link></h2>
      <Rail id="home_offers" name="Home: offers" products={offers} />
    </>
  );
}
