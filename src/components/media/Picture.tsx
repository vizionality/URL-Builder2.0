"use client";

import { useState } from "react";
import Image from "next/image";
import { ImageOff } from "lucide-react";
import { isGoogleImageUrl } from "@/lib/media-library";

// An image that fills its (relative) box: Google's resized through the app,
// then Google's own URL if that fails, then a placeholder. Only Google Ads'
// image host goes through the app's image optimizer (see next.config.ts);
// anything else is shown as it is. `eager` loads it straight away, for a page
// that prints (a lazy image below the fold may not have loaded by then).
export function Picture({
  src,
  alt,
  sizes,
  google,
  small = false,
  eager = false,
}: {
  src: string | null;
  alt: string;
  sizes: string;
  google: boolean;
  small?: boolean;
  eager?: boolean;
}) {
  const [step, setStep] = useState(0);
  if (!src || step >= 2) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-zinc-300" title={small ? (src ? "Image unavailable" : "No preview") : undefined}>
        <ImageOff size={small ? 16 : 28} aria-hidden />
        {!small && <span className="text-[11px] text-zinc-400">{src ? "Image unavailable" : "No preview"}</span>}
      </div>
    );
  }
  if (google && step === 0 && isGoogleImageUrl(src)) {
    return <Image src={src} alt={alt} fill sizes={sizes} loading={eager ? "eager" : "lazy"} className="object-contain" onError={() => setStep(1)} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- signed storage URLs change every load, so the optimizer can't cache them
    <img src={src} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" className="absolute inset-0 h-full w-full object-contain" onError={() => setStep(2)} />
  );
}
