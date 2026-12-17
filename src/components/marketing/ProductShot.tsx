"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";

// A screenshot of the app in a dark window frame, for the landing pages. The screenshots are the app's own
// screens with an invented organization's sample data (public/images/vizioniq).
//
// It plays once it scrolls into view: the screen's parts appear in order, top to bottom, as if the page were
// loading, and on a screenshot with a `cursor` path a pointer then glides to each point and clicks, with a soft
// ring on what it clicked (it's a picture, so nothing opens). The pointer goes round its path again every so
// often. Played with the Web Animations API, so nothing runs until it's seen; with reduced motion the screenshot
// simply shows, with no pointer.

// A part of the screen, as fractions of the image: it appears in its turn.
export type ShotRegion = { top: number; bottom: number; left?: number; right?: number };
// Where the pointer goes, as fractions of the image; `click` ends the move with a click and a ring.
export type ShotStop = { x: number; y: number; click?: boolean };

// The default order: four bands, top to bottom.
const BANDS: ShotRegion[] = [
  { top: 0, bottom: 0.25 },
  { top: 0.25, bottom: 0.5 },
  { top: 0.5, bottom: 0.75 },
  { top: 0.75, bottom: 1 },
];

const STEP_MS = 220;
const REVEAL_MS = 650;
const MOVE_MS = 1100;
const PAUSE_MS = 700;
const LOOP_GAP_MS = 4000;

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
const clip = (r: ShotRegion) =>
  `inset(${pct(r.top)} ${pct(1 - (r.right ?? 1))} ${pct(1 - r.bottom)} ${pct(r.left ?? 0)})`;

export function ProductShot({
  src,
  width,
  height,
  alt,
  priority = false,
  regions = BANDS,
  cursor,
}: {
  src: string;
  width: number;
  height: number;
  alt: string;
  priority?: boolean;
  regions?: ShotRegion[];
  cursor?: ShotStop[];
}) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = box.current;
    if (!node) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const parts = Array.from(node.querySelectorAll<HTMLElement>("[data-part]"));
    const pointer = node.querySelector<HTMLElement>("[data-pointer]");
    const ring = node.querySelector<HTMLElement>("[data-ring]");
    const running: Animation[] = [];
    let timer = 0;
    let cancelled = false;

    // Parts start faint, not invisible: a page's largest image painted at opacity 0 never counts as painted.
    parts.forEach((p) => (p.style.opacity = "0.12"));

    const tour = (startAt: number) => {
      if (!pointer || !ring || !cursor?.length) return;
      const w = node.clientWidth;
      const h = node.clientHeight;
      const at = (s: { x: number; y: number }) => `translate(${s.x * w}px, ${s.y * h}px)`;
      const total = cursor.length * (MOVE_MS + PAUSE_MS) + 600;
      const glide = "cubic-bezier(0.45, 0, 0.2, 1)";
      const frames: Keyframe[] = [{ transform: at({ x: 0.97, y: 1.05 }), opacity: 0, offset: 0, easing: glide }];
      const clicks: { s: ShotStop; t: number }[] = [];
      let t = 0;
      for (const s of cursor) {
        t += MOVE_MS;
        frames.push({ transform: at(s), opacity: 1, offset: t / total, easing: "linear" });
        if (s.click) clicks.push({ s, t });
        t += PAUSE_MS;
        frames.push({ transform: at(s), opacity: 1, offset: t / total, easing: glide });
      }
      frames.push({ transform: at(cursor[cursor.length - 1]), opacity: 0, offset: 1 });
      running.push(
        pointer.animate(frames, { duration: total, delay: startAt, fill: "both" })
      );
      for (const { s, t: when } of clicks) {
        running.push(
          ring.animate(
            [
              { transform: `${at(s)} translate(-50%, -50%) scale(0.4)`, opacity: 0.9 },
              { transform: `${at(s)} translate(-50%, -50%) scale(1.6)`, opacity: 0 },
            ],
            { duration: 900, delay: startAt + when + 120, easing: "ease-out" }
          )
        );
      }
      timer = window.setTimeout(() => {
        if (!cancelled) tour(0);
      }, startAt + total + LOOP_GAP_MS);
    };

    const play = () => {
      parts.forEach((p, i) =>
        running.push(
          p.animate(
            [
              { opacity: 0.12, transform: "translateY(10px)" },
              { opacity: 1, transform: "none" },
            ],
            { duration: REVEAL_MS, delay: i * STEP_MS, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" }
          )
        )
      );
      tour(parts.length * STEP_MS + REVEAL_MS);
    };

    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          seen.disconnect();
          play();
        }
      },
      { threshold: 0.25 }
    );
    seen.observe(node);
    return () => {
      cancelled = true;
      seen.disconnect();
      window.clearTimeout(timer);
      running.forEach((a) => a.cancel());
      parts.forEach((p) => (p.style.opacity = ""));
    };
  }, [cursor]);

  return (
    <figure className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-900 shadow-xl shadow-zinc-900/10">
      <div className="flex items-center gap-2 border-b border-zinc-800 px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" aria-hidden />
        <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" aria-hidden />
        <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" aria-hidden />
        <span className="ml-2 truncate text-xs text-zinc-400">app.vizionality.com</span>
      </div>
      <div ref={box} className="relative overflow-hidden" style={{ aspectRatio: `${width} / ${height}` }}>
        {/* The same image once per part, each clipped to its part: the browser fetches it once. */}
        {regions.map((r, i) => (
          <Image
            key={i}
            data-part=""
            src={src}
            alt={i === 0 ? alt : ""}
            aria-hidden={i === 0 ? undefined : true}
            width={width}
            height={height}
            priority={priority}
            sizes="(min-width: 1024px) 50vw, 100vw"
            className="absolute inset-0 block h-full w-full"
            style={{ clipPath: clip(r) }}
          />
        ))}
        {cursor?.length ? (
          <>
            <span
              data-ring=""
              aria-hidden
              className="pointer-events-none absolute left-0 top-0 h-12 w-12 rounded-full border-2 border-green-400 opacity-0"
            />
            <span data-pointer="" aria-hidden className="pointer-events-none absolute -left-1 -top-0.5 opacity-0">
              <svg width="22" height="22" viewBox="0 0 24 24" className="drop-shadow-[0_2px_3px_rgba(0,0,0,0.5)]">
                <path
                  d="M4 2l15 11.5-6.6 1 3.8 7.3-2.8 1.4-3.8-7.4L4 21z"
                  fill="#fff"
                  stroke="#111"
                  strokeWidth="1.3"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          </>
        ) : null}
      </div>
    </figure>
  );
}
