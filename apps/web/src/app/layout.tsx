import type { Metadata, Viewport } from "next";
import Link from "next/link";
import Script from "next/script";
import { Suspense } from "react";
import { ArchitectPanel } from "@/components/ArchitectPanel";
import { ConsentBanner, ConsentLink } from "@/components/ConsentBanner";
import { CategoryNav, CategoryNavView, HeaderBar, TabBar, TabBarView } from "@/components/Header";
import { Providers } from "@/components/Providers";
import { WelcomePopup } from "@/components/WelcomePopup";
import { consentBootstrap } from "@/lib/analytics";
import { getCatalogue } from "@/lib/catalogue";
import { TAGS } from "@/lib/tags";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: { default: "Konnex | Outdoor kit for British hills (demo store)", template: "%s | Konnex (demo)" },
  description: "Konnex demo shopfront: outdoor products with variants, built mobile first to show solutions architecture. No real orders.",
  robots: { index: false, follow: false },
  icons: {
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%231f4d3a'/%3E%3Cpath d='M6 24 L13 11 L17 18 L20 13 L26 24 Z' fill='%23d9692b'/%3E%3C/svg%3E",
  },
};

export const viewport: Viewport = { themeColor: "#1f4d3a", width: "device-width", initialScale: 1, viewportFit: "cover" };

const GTM_ID = TAGS.gtm_id;

// Tag IDs, Consent Mode v2 defaults and a returning visitor's stored choice,
// set before any tag can load (see consentBootstrap in lib/analytics.ts).
const CONSENT_DEFAULTS = consentBootstrap(TAGS);
// Consent Mode v2 defaults, set before any tag can load. A returning
// visitor's stored choice is re-applied straight away.
const CONSENT_DEFAULTS = `
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('consent', 'default', {
  ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
  analytics_storage: 'denied', functionality_storage: 'granted', security_storage: 'granted',
  wait_for_update: 500
});
gtag('set', 'ads_data_redaction', true);
try {
  var c = localStorage.getItem('kx-consent');
  if (c === 'granted' || c === 'denied') {
    gtag('consent', 'update', { ad_storage: c, ad_user_data: c, ad_personalization: c, analytics_storage: c });
  }
} catch (e) {}
`;

// The document shell only. The storefront's chrome lives in (shop)/layout.tsx
// (ShopChrome) and the back office's in admin/layout.tsx, so neither loads
// the other's scripts.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <head>
        <script id="consent-defaults" dangerouslySetInnerHTML={{ __html: CONSENT_DEFAULTS }} />
      </head>
      <body>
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
      </body>
      <body>{children}</body>
    </html>
  );
}
