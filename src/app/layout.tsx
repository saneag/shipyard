import type { Metadata } from "next";
import { ScrollbarController } from "@/components/ScrollbarController";
import "./globals.css";

export const metadata: Metadata = { title: "Shipyard" };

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
