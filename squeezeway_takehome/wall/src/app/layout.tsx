import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "Squeezeway Wall",
  description: "Site operator wall for Squeezeway bays",
};

// No app shell around the wall. The starter's sidebar and top bar linked to pages that
// don't exist and took space from the cameras, so they're gone; the wall's own header
// carries the brand, the site and the controls. Dark theme, system fonts, nothing
// fetched at build time.
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body className="flex h-screen flex-col overflow-hidden bg-background text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
