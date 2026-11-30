import type { Metadata, Viewport } from "next";
import { Figtree, Lora } from "next/font/google";
import "./globals.css";
import SolanaWalletProvider from "../provider/SolanaWalletProvider";
import NavBar from "@/components/NavBar";
import QueryProvider from "@/provider/QueryProvider";
import Footer from "@/components/Footer";
import DemoBanner from "@/components/demo/DemoBanner";
import { IS_TEST_NETWORK } from "@/lib/solana/network";

// Body text. Both faces are variable fonts, so every weight the app uses
// comes from one file each.
const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
});

// Headings (h1-h3, via `font-display` in globals.css).
const lora = Lora({
  variable: "--font-lora",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "El Solar — Vacation Rentals in the Colombian Andes",
    template: "%s | El Solar",
  },
  description:
    "Book vacation stays in the Colombian Andes with USDC payments on Solana. Rooms and apartment surrounded by nature, pool, and hiking trails.",
  metadataBase: new URL("https://el-solar.vercel.app"),
  openGraph: {
    title: "El Solar — Vacation Rentals in the Colombian Andes",
    description:
      "Book vacation stays with USDC payments on Solana. Rooms and apartment with nature, pool, and hiking trails in the Colombian Andes.",
    url: "https://el-solar.vercel.app",
    siteName: "El Solar",
    locale: "en_US",
    type: "website",
    images: [
      {
        url: "/el-solar-preview-1.jpg",
        alt: "El Solar Vacation Rentals in the Colombian Andes",
      },
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // The font variables must sit on <html>: Tailwind sets the base font
    // there, and a variable defined lower down would leave it undefined.
    // data-scroll-behavior lets Next turn smooth scrolling off during route
    // changes; data-test-network sizes the nav's phone strip (globals.css).
    <html
      lang="en"
      className={`${figtree.variable} ${lora.variable}`}
      data-scroll-behavior="smooth"
      data-test-network={IS_TEST_NETWORK || undefined}
    >
      <body className="antialiased min-h-dvh flex flex-col">
        <QueryProvider>
          <SolanaWalletProvider>
            <NavBar />
            <main className="pt-(--nav-height) pb-20 flex-1">
              <DemoBanner />
              {children}
            </main>
            <Footer />
          </SolanaWalletProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
