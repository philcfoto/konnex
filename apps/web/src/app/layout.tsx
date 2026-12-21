import type { Metadata, Viewport } from "next";
import { consentBootstrap } from "@/lib/analytics";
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

// Tag IDs, Consent Mode v2 defaults and a returning visitor's stored choice,
// set before any tag can load (see consentBootstrap in lib/analytics.ts).
// GTM itself loads only in the storefront chrome (ShopChrome).
const CONSENT_DEFAULTS = consentBootstrap(TAGS);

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
