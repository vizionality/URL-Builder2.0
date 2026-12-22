import type { MetadataRoute } from "next";
import { getAllPosts } from "@/lib/blog";
import { absoluteUrl } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  // Not "/": it redirects to the agency site (lib/home-redirect.ts).
  const entries: MetadataRoute.Sitemap = [];

  // Per-campaign landing pages.
  for (const slug of [
    "utm-spreadsheet",
    "utm-for-teams",
    "utm-naming-convention",
    "best-utm-builder",
    "nonprofit-reporting-dashboard",
    "google-ad-grant-health",
    "small-business-marketing-software",
    "dental-marketing-dashboard",
  ]) {
    entries.push({
      url: absoluteUrl(`/lp/${slug}`),
      changeFrequency: "monthly",
      priority: 0.8,
    });
  }

  entries.push({
    url: absoluteUrl("/blog"),
    changeFrequency: "weekly",
    priority: 0.8,
  });
  for (const post of getAllPosts()) {
    entries.push({
      url: absoluteUrl(`/blog/${post.slug}`),
      lastModified: new Date(
        `${post.dateModified ?? post.datePublished}T00:00:00Z`
      ),
      changeFrequency: "monthly",
      priority: 0.7,
    });
  }

  return entries;
}
