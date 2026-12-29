import type { Metadata, Viewport } from "next";
import { Big_Shoulders, Doto, Hanken_Grotesk } from "next/font/google";
import { cookies } from "next/headers";
import { Nav } from "@/components/nav";
import { TimeZone } from "@/components/time-zone";
import "./globals.css";

const display = Big_Shoulders({ variable: "--font-display", subsets: ["latin"], adjustFontFallback: false });
const text = Hanken_Grotesk({ variable: "--font-text", subsets: ["latin"] });
const dot = Doto({ variable: "--font-doto", subsets: ["latin"], adjustFontFallback: false });

export const metadata: Metadata = {
  title: { default: "Coach", template: "%s, Coach" },
  description: "A fitness coach that remembers you",
};
export const viewport: Viewport = { themeColor: "#d3d5d7" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const zone = (await cookies()).get("tz")?.value;
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${dot.variable} antialiased`}>
      <body className="flex min-h-dvh flex-col font-sans">
        <TimeZone known={zone && encodeURIComponent(decodeURIComponent(zone))} />
        <Nav />
        {children}
      </body>
    </html>
  );
}
