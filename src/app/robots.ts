import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  // Keep the signed-in app (client pages live under /c/), auth flows, the
  // welcome page after sign-up, the daily email's unsubscribe page, campaign
  // plan review links, donation key request links and the API out of the index.
  const disallow = ["/c/", "/app", "/account", "/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/welcome", "/unsubscribe", "/review/", "/connect/", "/api/"];

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow,
      },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
    host: absoluteUrl("/"),
  };
}
