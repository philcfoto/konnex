import Link from "next/link";
import { cacheLife } from "next/cache";
import { ArchInfo } from "@/components/ArchInfo";
import { HeroSignup } from "@/components/HeroSignup";
import { ListTracker } from "@/components/ListTracker";
import { ProductArt } from "@/components/ProductArt";
import { ProductCard } from "@/components/ProductCard";
import { itemFromProduct } from "@/lib/analytics";
import { getCatalogue } from "@/lib/catalogue";
import type { Product } from "@/lib/types";

function Rail({ id, name, products }: { id: string; name: string; products: Product[] }) {
  const items = products.map((p, i) => itemFromProduct(p, null, 1, { index: i, item_list_id: id, item_list_name: name }));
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
  const { categories, products } = await getCatalogue();
  const newIn = products.filter((p) => p.isNew).slice(0, 8);
  const offers = products.filter((p) => p.was).slice(0, 8);
  return (
    <>
      <ArchInfo
        route="/"
        mode="static"
        data="getCatalogue() from PostgreSQL, cached with 'use cache' (cacheLife hours, tag catalogue)"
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
        {categories.slice(0, 8).map((c) => {
          const p = products.find((x) => x.category === c.slug);
          return (
            <Link key={c.slug} className="tile" href={`/c/${c.slug}`}>
              <ProductArt shape={c.shape} hex={p?.variants[0].hex ?? "#4a5560"} view={2} />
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
