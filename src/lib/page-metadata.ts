// Every public page's metadata, share tags included. Pure (unit-tested in test/page-metadata.test.ts).
//
// Next merges metadata shallowly: a page that sets `openGraph` replaces the root's whole object, image and all,
// so every public page shared with no picture. Building each page's tags here gives it its own title,
// description, address and the generated share image (app/opengraph-image.tsx), and fits the description to
// what search results show.
import type { Metadata } from "next";
import { SITE_NAME } from "@/lib/site";

export const SHARE_IMAGE = { url: "/opengraph-image", width: 1200, height: 630, alt: SITE_NAME };

// Google shows about this much of a description before cutting it off.
export const DESCRIPTION_LIMIT = 160;

// Whole sentences while they fit, else the first one cut at a word with an ellipsis.
export function fitDescription(text: string, limit = DESCRIPTION_LIMIT): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= limit) return clean;
  const sentences = clean.match(/[^.!?]+[.!?]+(?=\s|$)/g) ?? [];
  let out = "";
  for (const sentence of sentences) {
    const next = `${out} ${sentence.trim()}`.trim();
    if (next.length > limit) break;
    out = next;
  }
  if (out.length >= 70) return out;
  const cut = clean.slice(0, limit - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:]$/, "")}\u2026`;
}

export type PageMetadataInput = {
  // The title as it should read; `template: true` lets the layout add " | VizionIQ".
  title: string;
  template?: boolean;
  description: string;
  // The page's path from the site root: its canonical address.
  path: string;
  keywords?: string[];
  robots?: Metadata["robots"];
  article?: { publishedTime: string; modifiedTime?: string; author: string };
};

export function pageMetadata({ title, template = false, description, path, keywords, robots, article }: PageMetadataInput): Metadata {
  const fitted = fitDescription(description);
  const shareTitle = template ? `${title} | ${SITE_NAME}` : title;
  return {
    title: template ? title : { absolute: title },
    description: fitted,
    ...(keywords ? { keywords } : {}),
    ...(article ? { authors: [{ name: article.author }] } : {}),
    alternates: { canonical: path },
    ...(robots ? { robots } : {}),
    openGraph: {
      type: article ? "article" : "website",
      siteName: SITE_NAME,
      locale: "en_US",
      url: path,
      title: shareTitle,
      description: fitted,
      images: [SHARE_IMAGE],
      ...(article
        ? { publishedTime: article.publishedTime, modifiedTime: article.modifiedTime ?? article.publishedTime, authors: [article.author] }
        : {}),
    },
    twitter: { card: "summary_large_image", title: shareTitle, description: fitted, images: [SHARE_IMAGE.url] },
  };
}
