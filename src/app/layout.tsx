import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const ui = Bricolage_Grotesque({ variable: "--font-ui", subsets: ["latin"], axes: ["opsz", "wdth"] });
const code = JetBrains_Mono({ variable: "--font-code", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Sosie · Your AI twin for short-form video",
  description:
    "Build a model of yourself from your photos, then batch vertical talking videos for Reels, Shorts and TikTok. Costs shown before every paid step, and an in-browser likeness check on every frame.",
};

export const viewport: Viewport = { themeColor: "#1b1917", colorScheme: "dark" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${ui.variable} ${code.variable} antialiased`}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
