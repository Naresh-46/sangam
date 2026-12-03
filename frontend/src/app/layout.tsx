import type { Metadata } from "next";
import "./design-tokens.css";
import "./styles.css";
import "./roles.css";
import "./presentation-theme.css";
import "./healthcare-public.css";

export const metadata: Metadata = {
  title: "ANATA | Medicine Verification & Regulatory Information",
  description:
    "Verify medicine identifiers and batch QR codes, inspect manufacturing details, and read evidence-based medicine and Indian regulatory information.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
