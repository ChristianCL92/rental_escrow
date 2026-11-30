import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The e2e suite runs a second dev server (NEXT_PUBLIC_DEMO_WALLET on)
  // next to the default one; each needs its own build folder.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
};

export default nextConfig;
