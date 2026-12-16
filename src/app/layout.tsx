import type { Metadata, Viewport } from "next";
import { getPortalConfig } from "@/lib/config";
import "./globals.css";

export function generateMetadata(): Metadata {
  const cfg = getPortalConfig();
  return {
    title: `24/7 Emergency Dispatch | ${cfg.companyName}`,
    description: `Fast mobile photo & address intake for ${cfg.companyName} (${cfg.cityLabel}).`,
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#020617",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased selection:bg-blue-500/30">
        {children}
      </body>
    </html>
  );
}
