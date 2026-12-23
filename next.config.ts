import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A second build or dev server can use its own folder (NEXT_DIST_DIR=.next-e2e) without
  // clobbering the running one.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
