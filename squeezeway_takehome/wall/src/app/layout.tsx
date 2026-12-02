import type { Metadata } from "next";

import { AppSidebar } from "@/components/shell/app-sidebar";
import { Navbar } from "@/components/shell/navbar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

import "./globals.css";

export const metadata: Metadata = {
  title: "Squeezeway Wall",
  description: "Site operator wall for Squeezeway bays",
};

// The product shell: sidebar on the left, top bar, and the page inside. Dark,
// system fonts, nothing that depends on the network at build time. The shell is
// finished; the page is yours.
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-background text-foreground antialiased">
        <SidebarProvider defaultOpen={false}>
          <AppSidebar />
          <SidebarInset className="flex h-screen flex-col overflow-hidden">
            <Navbar title="Wall" />
            {children}
          </SidebarInset>
        </SidebarProvider>
      </body>
    </html>
  );
}
