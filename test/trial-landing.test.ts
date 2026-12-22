import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import Dental, { metadata as dentalMeta } from "@/app/lp/dental-marketing-dashboard/page";
import SmallBusiness, { metadata as smallMeta } from "@/app/lp/small-business-marketing-software/page";
import sitemap from "@/app/sitemap";
import { trackLandingClick } from "@/lib/analytics";
import { withCampaign } from "@/lib/campaign-params";
import { DESCRIPTION_LIMIT } from "@/lib/page-metadata";

// The paid search pages (components/marketing/TrialLanding.tsx).
const PAGES = [
  { slug: "small-business-marketing-software", html: renderToStaticMarkup(SmallBusiness()), meta: smallMeta },
  { slug: "dental-marketing-dashboard", html: renderToStaticMarkup(Dental()), meta: dentalMeta },
];

describe("withCampaign", () => {
  it("takes utm values and click IDs along, and nothing else", () => {
    expect(withCampaign("/sign-up", "?utm_source=google&utm_term=a%20b&gclid=x1&gbraid=y&code=secret&email=a%40b.c")).toBe(
      "/sign-up?utm_source=google&utm_term=a+b&gclid=x1&gbraid=y"
    );
    expect(withCampaign("https://example.com/demo", "?gclid=x1")).toBe("https://example.com/demo?gclid=x1");
    expect(withCampaign("/sign-up", "")).toBe("/sign-up");
  });
});

describe.each(PAGES)("/lp/$slug", ({ slug, html, meta }) => {
  it("offers the trial and a demo, and no other way off the page but the legal links", () => {
    const links = new Set([...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]));
    expect([...links].sort()).toEqual(["/privacy", "/sign-up", "/terms", "https://vizionality.com/book-a-demo"]);
  });

  it("has one h1, sample labels on both screens, and no dashes or nonprofit content", () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html.match(/>Sample data</g)).toHaveLength(2);
    expect(html).not.toMatch(/[\u2013\u2014]/);
    expect(html).not.toMatch(/donat|donor|ad grant|nonprofit/i);
  });

  it("has its own title, a description that fits, its address and a sitemap entry", () => {
    expect((meta.title as { absolute: string }).absolute).toMatch(/ \| VizionIQ$/);
    expect(meta.description!.length).toBeLessThanOrEqual(DESCRIPTION_LIMIT);
    expect(meta.description).not.toContain("\u2026");
    expect(meta.description).toContain("no credit card");
    expect(meta.alternates?.canonical).toBe(`/lp/${slug}`);
    expect(sitemap().some((e) => e.url.endsWith(`/lp/${slug}`))).toBe(true);
  });
});

describe("trackLandingClick", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reports the page and the button to GTM only, from the public pages only", () => {
    const fbq = vi.fn();
    const win = { location: { pathname: "/lp/dental-marketing-dashboard" }, dataLayer: [] as object[], fbq };
    vi.stubGlobal("window", win);
    trackLandingClick("trial_click", "dental-marketing-dashboard", "hero");
    expect(win.dataLayer).toEqual([{ event: "trial_click", page: "dental-marketing-dashboard", placement: "hero" }]);
    expect(fbq).not.toHaveBeenCalled();
    win.location.pathname = "/dashboard";
    trackLandingClick("demo_click", "x", "hero");
    expect(win.dataLayer).toHaveLength(1);
  });
});
