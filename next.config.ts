import type { NextConfig } from "next";

// Every page is personal to the signed-in user, so nothing here is cached or prerendered.
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
