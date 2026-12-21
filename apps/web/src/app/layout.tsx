import type { Metadata, Viewport } from "next";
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
      <body>{children}</body>
    </html>
  );
}
