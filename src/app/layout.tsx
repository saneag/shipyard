import type { Metadata } from "next";
import { ScrollbarController } from "@/components/ScrollbarController";
import "./globals.css";

export const metadata: Metadata = { title: "Shipyard", description: "Run deploy scripts and watch live logs.", robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ScrollbarController />
        {children}
      </body>
    </html>
  );
}
