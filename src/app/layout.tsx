import type { Metadata, Viewport } from "next";
import { Fraunces, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

// Both families are downloaded at build time and served from this app; no font requests leave the site.
const serif = Fraunces({ subsets: ["latin"], variable: "--font-serif", axes: ["opsz"], display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Proofline",
  description: "Which records prove it? Decides placement eligibility and cites the fewest records that prove the answer.",
  // Inline icon: an index card on a line. No extra file, no external request.
  icons: {
    icon:
      "data:image/svg+xml," +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#f2ece0"/><rect x="7" y="6" width="18" height="17" fill="#fbf8f1" stroke="#1b1914" stroke-width="1.5"/><path d="M7 11h18" stroke="#cf3a1d" stroke-width="2"/><path d="M3 26h26" stroke="#1b1914" stroke-width="1.5"/></svg>',
      ),
  },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f2ece0" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
