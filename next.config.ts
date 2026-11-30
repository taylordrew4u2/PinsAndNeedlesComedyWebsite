import type { NextConfig } from "next";
import { POST_RENAMES } from "./src/lib/post-renames";

const nextConfig: NextConfig = {
  images: { remotePatterns: [{ protocol: "https", hostname: "**" }] },
  async redirects() {
    return POST_RENAMES.map(({ from, to }) => ({
      source: `/news/${from}`,
      destination: `/news/${to}`,
      permanent: true,
    }));
  },
};

export default nextConfig;
