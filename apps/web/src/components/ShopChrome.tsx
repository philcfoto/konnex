import Link from "next/link";
import Script from "next/script";
import { Suspense } from "react";
import { ArchitectPanel } from "@/components/ArchitectPanel";
import { ConsentBanner, ConsentLink } from "@/components/ConsentBanner";
import { CategoryNav, CategoryNavView, HeaderBar, TabBar, TabBarView } from "@/components/Header";
import { Providers } from "@/components/Providers";
import { WelcomePopup } from "@/components/WelcomePopup";
import { getNav } from "@/lib/catalogue";
import { buildMenu } from "@/lib/menu";
import { TAGS } from "@/lib/tags";

// The storefront's header, footer, tag manager, consent banner and sign-up
// pop-up. Used by the (shop) layout and the 404 page; the admin console has
// its own chrome and loads none of this.
const GTM_ID = TAGS.gtm_id;

async function Categories() {
  const menu = buildMenu(await getNav());
  return (
    <Suspense fallback={<CategoryNavView menu={menu} />}>
      <CategoryNav menu={menu} />
    </Suspense>
  );
}

export function ShopChrome({ children }: { children: React.ReactNode }) {
  return (
    <>
      {GTM_ID && (
        <noscript>
          <iframe src={`https://www.googletagmanager.com/ns.html?id=${GTM_ID}`} height="0" width="0" style={{ display: "none", visibility: "hidden" }} title="Google Tag Manager" />
        </noscript>
      )}
      {GTM_ID && (
        <Script id="gtm" strategy="afterInteractive">
          {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${GTM_ID}');`}
        </Script>
      )}
      <a className="skip-link" href="#main">Skip to content</a>
      <div className="demo-banner">
        Demo store for a solutions architecture portfolio. No real orders or payments.{" "}
        <a href="https://www.philcarpenter.co.uk/konnex/">Read the blueprint</a>
      </div>
      <Providers>
        <HeaderBar>
          <Categories />
        </HeaderBar>
        <main id="main" tabIndex={-1}>{children}</main>
        <footer className="foot">
          <div className="foot-inner">
            <div>
              <strong>Konnex</strong>
              <p>A fictional UK outdoor retailer. Brands, products and prices are invented for a portfolio demo.</p>
            </div>
            <div>
              <strong>Demo notes</strong>
              <p>
                Payments use Stripe test mode. Free UK delivery over £50. <Link href="/shop">Browse everything</Link>.
              </p>
            </div>
            <div>
              <strong>Privacy</strong>
              <p><ConsentLink /></p>
            </div>
          </div>
        </footer>
        <Suspense fallback={<TabBarView />}>
          <TabBar />
        </Suspense>
        <ArchitectPanel />
        <ConsentBanner />
        <Suspense fallback={null}>
          <WelcomePopup />
        </Suspense>
      </Providers>
    </>
  );
}
