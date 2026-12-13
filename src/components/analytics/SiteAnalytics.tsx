"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { usePathname } from "next/navigation";
import { GTM_ID, HAS_GTM, HAS_META_PIXEL, HAS_TAGS, META_PIXEL_ID } from "@/lib/analytics";
import { fullLoadTarget, tagsAllowed } from "@/lib/tags";

const CLICKABLE = 'a, button, [role="button"], input[type="submit"], input[type="button"]';

// Loads Google Tag Manager and the Meta Pixel on the public site only (lib/tags.ts), and only when the matching
// env vars are set. GA4 and Google Ads are configured inside the GTM container, not here. Nothing loads in the
// app, so the tags never see clients, Google data or anything done there.
//
// Once loaded, the tags can't be unloaded, and they report page changes made without a page load. So they load
// only when the page this document first loaded on is public, and from then on a click on a link to another page
// of the site is a full page load: the next page starts without them, unless it's public and loads them itself.
// Pages reached from the app without a page load (a click on Privacy in the app) have no tags.
export function SiteAnalytics() {
  const pathname = usePathname();
  // The root layout stays mounted across page changes, so this is the page the document first loaded on.
  const [firstPath] = useState(pathname);
  const on = HAS_TAGS && tagsAllowed(firstPath);

  useEffect(() => {
    if (!on) return;

    function onClick(e: MouseEvent) {
      const el = (e.target as Element | null)?.closest?.(CLICKABLE);
      if (!el) return;
      const anchor = el.closest("a");

      // ui_click for GTM triggers: its built-in click triggers miss clicks on pages that render in the browser.
      // Make Data Layer Variables for click_text / click_url and a Custom Event trigger on `ui_click`.
      if (HAS_GTM) {
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({
          event: "ui_click",
          click_text: (el.textContent ?? "").trim().slice(0, 120),
          click_url: anchor?.getAttribute("href") ?? "",
          click_id: el.getAttribute("id") ?? "",
          click_classes: el.getAttribute("class") ?? "",
          click_tag: el.tagName.toLowerCase(),
        });
      }

      // A full page load instead of Next's page change. Runs before Link's own handler, which then leaves a
      // click whose default is prevented alone. New tabs, downloads and modified clicks stay the browser's.
      if (!anchor || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = anchor.getAttribute("target");
      if ((target && target !== "_self") || anchor.hasAttribute("download")) return;
      const to = fullLoadTarget(anchor.getAttribute("href"), window.location.href);
      if (!to) return;
      e.preventDefault();
      window.location.assign(to);
    }

    // Capture phase, so this runs before any handler on the page, which might stop the click or navigate.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [on]);

  if (!on) return null;
  return (
    <>
      {HAS_GTM && (
        <Script id="gtm-init" strategy="afterInteractive">
          {`
            (function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
            new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
            j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
            'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
            })(window,document,'script','dataLayer','${GTM_ID}');
          `}
        </Script>
      )}

      {HAS_META_PIXEL && (
        <Script id="meta-pixel" strategy="afterInteractive">
          {`
            !function(f,b,e,v,n,t,s)
            {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};
            if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
            n.queue=[];t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];
            s.parentNode.insertBefore(t,s)}(window, document,'script',
            'https://connect.facebook.net/en_US/fbevents.js');
            fbq.disablePushState = true;
            fbq('init', '${META_PIXEL_ID}');
            fbq('track', 'PageView');
            (window.fbqPending || []).splice(0).forEach(function (a) { fbq.apply(null, a); });
          `}
        </Script>
      )}
    </>
  );
}

// The <noscript> GTM fallback iframe, for visitors without JavaScript, on the same public pages. Rendered at the
// top of <body>. No-op unless GTM is configured.
export function GtmNoScript() {
  const pathname = usePathname();
  if (!HAS_GTM || !tagsAllowed(pathname)) return null;
  return (
    <noscript>
      <iframe
        src={`https://www.googletagmanager.com/ns.html?id=${GTM_ID}`}
        height="0"
        width="0"
        style={{ display: "none", visibility: "hidden" }}
        title="Google Tag Manager"
      />
    </noscript>
  );
}
