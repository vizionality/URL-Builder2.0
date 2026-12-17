import { ImageResponse } from "next/og";
import { SITE_NAME } from "@/lib/site";

// The link preview for every public page (the home page, landing pages, blog, privacy and terms): before it,
// a shared link showed no picture. Generated, so the name stays in step with SITE_NAME. lib/page-metadata.ts
// names it on each page, since a page that sets its own Open Graph tags drops the root's image.
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = `${SITE_NAME}: campaign links, GA4 reporting and results in one dashboard`;

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "#0a0a0d",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <div
            style={{
              width: 88,
              height: 88,
              borderRadius: 20,
              background: "#12b795",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 56,
              fontWeight: 700,
            }}
          >
            V
          </div>
          <div style={{ fontSize: 52, fontWeight: 700 }}>{SITE_NAME}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 68, fontWeight: 700, lineHeight: 1.1, maxWidth: 980 }}>
            Campaign links, GA4 reporting and results in one dashboard.
          </div>
          <div style={{ fontSize: 30, color: "#a1a1ab" }}>Free for 30 days. GA4 and UTM Builder free after.</div>
        </div>
      </div>
    ),
    size
  );
}
