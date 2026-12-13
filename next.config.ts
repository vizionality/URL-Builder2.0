import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `next dev` would otherwise write an AGENTS.md into the project (and offer
  // upgrade prompts for coding agents); the project's own notes are CLAUDE.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  images: {
    // Google Ads image assets in the Media Library: resized and served from the
    // app's own domain (ad blockers block Google's ad image host). Nothing else
    // can be fetched through the image optimizer, which anyone can call.
    remotePatterns: [
      { protocol: "https", hostname: "tpc.googlesyndication.com", port: "", pathname: "/simgad/**", search: "" },
    ],
    // An image asset never changes under its URL: keep resized copies 31 days.
    minimumCacheTTL: 2678400,
  },
  async headers() {
    return [
      {
        // Browsers keep each response's declared type instead of guessing one.
        // Other pages and sites learn only which site a visitor came from,
        // never the page: app addresses carry Google data and secret links,
        // and the public pages' analytics tags read the previous page's
        // address (lib/tags.ts). Cross-site requests keep the origin, which
        // Turnstile checks.
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin" },
        ],
      },
      {
        // No other site can show the app inside a frame, where a hidden page
        // could trick a signed-in person into clicking (clickjacking). Client
        // portal links (/portal, read-only) can still be embedded.
        source: "/:path((?!portal/|portal$).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
};

export default nextConfig;
