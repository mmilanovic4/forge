"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

// next-themes renders an inline <script> that applies the saved theme before
// the first paint. It only has that job in the server's HTML: React never runs
// a script it creates on the client, and React 19 warns whenever it does —
// which happens each time a page under a layout calls notFound() and the tree
// is rendered again in the browser. There it goes out as a data block, which
// React leaves alone. next-themes already sets suppressHydrationWarning on the
// element, so the type differing from the server's is not a mismatch.
const scriptProps =
  typeof window === "undefined" ? undefined : { type: "application/json" };

export function ThemeProvider({ children, ...props }) {
  return (
    <NextThemesProvider scriptProps={scriptProps} {...props}>
      {children}
    </NextThemesProvider>
  );
}
