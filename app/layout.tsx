// The fonts come from a package, not from next/font/google: that one downloads them during a build, which then fails without internet.
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata } from "next";
import "./globals.css";
import ThemeToggle from "@/components/ThemeToggle";
import UpdateButton from "@/components/UpdateButton";

export const metadata: Metadata = {
  title: "Python Teacher",
  description: "A personal AI tutor for Python and its ecosystem",
};

// Runs before the body paints (see the <script> below) — reads the person's own saved choice and applies
// it to <html> immediately, so the page never flashes the OS-preference theme for a frame before swapping
// to the manually chosen one. No dependency on React/hydration; this must run as plain, synchronous JS.
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("pt-theme");if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t;}}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}
      // THEME_INIT_SCRIPT below sets `data-theme` on this element directly, before React hydrates —
      // React's server-rendered output never has that attribute (it's applied by plain JS, not JSX), so
      // without this, hydration flags it as a mismatch every time a theme was actually saved (a real
      // reported case). suppressHydrationWarning only silences the mismatch warning for THIS element's own
      // attributes — it doesn't disable hydration checks anywhere else in the tree.
      suppressHydrationWarning
    >
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: our own constant, run before first paint to set the theme without a flash */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        {children}
        <ThemeToggle />
        <UpdateButton />
      </body>
    </html>
  );
}
