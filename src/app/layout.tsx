import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Proofline",
  description: "Which records prove it? A Context War agent for placement eligibility.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
