import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Google Ads image assets in the Media Library: resized and served from the
    // app's own domain (ad blockers block Google's ad image host). Nothing else
    // can be fetched through the image optimizer.
    remotePatterns: [
      { protocol: "https", hostname: "tpc.googlesyndication.com", port: "", pathname: "/simgad/**", search: "" },
      { protocol: "https", hostname: "**.googleusercontent.com", port: "", pathname: "/**", search: "" },
    ],
    // An image asset never changes under its URL: keep resized copies 31 days.
    minimumCacheTTL: 2678400,
  },
};

export default nextConfig;
