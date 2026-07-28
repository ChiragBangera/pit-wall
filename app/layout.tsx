import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${protocol}://${host}`;

  return {
    metadataBase: new URL(origin),
    title: {
      default: "Pole Position F1",
      template: "%s | Pole Position F1",
    },
    description: "Compare Formula 1 acceleration, telemetry, corner performance, and race pace with exact lap and tyre context.",
    icons: {
      icon: "/favicon.svg",
      shortcut: "/favicon.svg",
    },
    openGraph: {
      title: "Pole Position F1 — Driver Performance Analysis",
      description: "Compare Formula 1 acceleration, telemetry, corner performance, and race pace with exact lap context.",
      type: "website",
      url: origin,
      images: [{ url: `${origin}/og.png`, width: 1792, height: 1024, alt: "Pole Position F1 driver performance analysis" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "Pole Position F1 — Driver Performance Analysis",
      description: "Compare Formula 1 acceleration, telemetry, corner performance, and race pace with exact lap context.",
      images: [`${origin}/og.png`],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        {children}
      </body>
    </html>
  );
}
