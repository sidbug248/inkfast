import type { Metadata, Viewport } from "next";
import "./fonts.css";
import "./tokens.css";
import "./base.css";
import "./receipt.css";
import "./screens.css";
import "./home.css";
import "./rescue.css";
import "./forms.css";
import "./brand.css";
import { printScript } from "@/lib/print-once";
import { envOf } from "@/lib/env.mjs";

// Fetched early, so a page doesn't redraw when its type arrives. The display face, Fredoka, sets the wordmark,
// titles, big numbers and the stamp.
const FIRST_FONTS = [
  { href: "/fonts/atkinson-next-latin.woff2", type: "font/woff2" },
  { href: "/fonts/atkinson-mono-latin.woff2", type: "font/woff2" },
  { href: "/fonts/fredoka-latin.ttf", type: "font/ttf" },
];

export const metadata: Metadata = {
  metadataBase: new URL(envOf("URL") ?? "http://localhost:3000"),
  title: { default: "Inkfast", template: "%s | Inkfast" },
  description: "Put it in ink. Proof for the AI work your business already runs.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#dedbd3" },
    { media: "(prefers-color-scheme: dark)", color: "#090a0d" },
  ],
};

// Applies a remembered theme before first paint, so the page never flashes the wrong one.
const themeScript = `try{var t=localStorage.getItem("receipts-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {FIRST_FONTS.map((font) => (
          <link key={font.href} rel="preload" href={font.href} as="font" type={font.type} crossOrigin="" />
        ))}
        <script dangerouslySetInnerHTML={{ __html: `${themeScript};${printScript}` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
