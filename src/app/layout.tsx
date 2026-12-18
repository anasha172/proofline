import type { Metadata, Viewport } from "next";
import { Fraunces, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

// Both families are downloaded at build time and served from this app; no font requests leave the site.
const serif = Fraunces({ subsets: ["latin"], variable: "--font-serif", axes: ["opsz"], display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Proofline",
  description: "Which records prove it? Decides placement eligibility and cites the fewest records that prove the answer.",
  // Icon: src/app/icon.svg (Next.js file convention).
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f2ece0" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
