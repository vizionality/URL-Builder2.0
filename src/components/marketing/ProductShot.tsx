"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";

// A screenshot of the app in a dark window frame, for the landing pages. The screenshots are the app's own
// screens with an invented organization's sample data (public/images/vizioniq).
//
// It plays once it scrolls into view: a soft edge sweeps down the screen, revealing it top to bottom as if the page
// were loading, and on a screenshot with a `cursor` path a soft white dot then glides to each point and "clicks",
// dipping slightly with a green ripple on what it clicked (it's a picture, so nothing opens). The dot goes round its
// path again every so often. Played with the Web Animations API, so nothing runs until it's seen; with reduced
// motion the screenshot simply shows, with no dot.

// Where the dot goes, as fractions of the image; `click` ends the move with a click and a ripple.
export type ShotStop = { x: number; y: number; click?: boolean };

const SWEEP_MS = 1400;
const MOVE_MS = 1100;
const PAUSE_MS = 700;
const LOOP_GAP_MS = 4000;
const EASE = "cubic-bezier(0.45, 0, 0.2, 1)";

// The sweep's mask: opaque above a soft edge, clear below it. The mask is three images tall and slides up, so the
// edge travels from above the top to below the bottom.
const MASK = "linear-gradient(to bottom, #000 0%, #000 33%, transparent 45%, transparent 100%)";

export function ProductShot({
  src,
  width,
  height,
  alt,
  priority = false,
  cursor,
  label,
}: {
  src: string;
  width: number;
  height: number;
  alt: string;
  priority?: boolean;
  cursor?: ShotStop[];
  /** A note in the window bar, e.g. "Sample data". */
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = box.current;
    if (!node) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const base = node.querySelector<HTMLElement>("[data-base]");
    const sweep = node.querySelector<HTMLElement>("[data-sweep]");
    const dot = node.querySelector<HTMLElement>("[data-dot]");
    const ripple = node.querySelector<HTMLElement>("[data-ripple]");
    if (!base || !sweep) return;
    const running: Animation[] = [];
    let timer = 0;
    let cancelled = false;

    // Until it plays: the screen faint underneath (faint, not invisible: an image painted at opacity 0 never counts
    // as the page's largest paint) and the sweep's layer masked off.
    base.style.opacity = "0.12";
    sweep.style.visibility = "visible";

    const tour = (startAt: number) => {
      if (!dot || !ripple || !cursor?.length) return;
      const w = node.clientWidth;
      const h = node.clientHeight;
      const at = (s: { x: number; y: number }, scale = 1) =>
        `translate(${s.x * w}px, ${s.y * h}px) translate(-50%, -50%) scale(${scale})`;
      const total = cursor.length * (MOVE_MS + PAUSE_MS) + 600;
      const frames: Keyframe[] = [{ transform: at({ x: 0.92, y: 1.04 }), opacity: 0, offset: 0, easing: EASE }];
      const clicks: { s: ShotStop; t: number }[] = [];
      let t = 0;
      for (const s of cursor) {
        t += MOVE_MS;
        frames.push({ transform: at(s), opacity: 1, offset: t / total, easing: "ease-out" });
        if (s.click) {
          clicks.push({ s, t });
          frames.push({ transform: at(s, 0.75), opacity: 1, offset: (t + 160) / total, easing: "ease-out" });
          frames.push({ transform: at(s), opacity: 1, offset: (t + 360) / total, easing: "linear" });
        }
        t += PAUSE_MS;
        frames.push({ transform: at(s), opacity: 1, offset: t / total, easing: EASE });
      }
      frames.push({ transform: at(cursor[cursor.length - 1]), opacity: 0, offset: 1 });
      running.push(dot.animate(frames, { duration: total, delay: startAt, fill: "both" }));
      for (const { s, t: when } of clicks) {
        running.push(
          ripple.animate(
            [
              { transform: at(s, 0.5), opacity: 0.8 },
              { transform: at(s, 1.8), opacity: 0 },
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
      running.push(
        sweep.animate(
          [
            { maskPosition: "0% 100%", WebkitMaskPosition: "0% 100%" },
            { maskPosition: "0% 0%", WebkitMaskPosition: "0% 0%" },
          ] as Keyframe[],
          { duration: SWEEP_MS, easing: "cubic-bezier(0.33, 0, 0.2, 1)", fill: "both" }
        )
      );
      running.push(base.animate([{ opacity: 0.12 }, { opacity: 1 }], { duration: SWEEP_MS, delay: SWEEP_MS * 0.6, fill: "both" }));
      tour(SWEEP_MS + 200);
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
      base.style.opacity = "";
      sweep.style.visibility = "";
    };
  }, [cursor]);

  const image = (extra: Record<string, string>, label: boolean) => (
    <Image
      {...extra}
      src={src}
      alt={label ? alt : ""}
      aria-hidden={label ? undefined : true}
      width={width}
      height={height}
      priority={priority}
      sizes="(min-width: 1024px) 50vw, 100vw"
      className="absolute inset-0 block h-full w-full"
    />
  );

  return (
    <figure className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-900 shadow-xl shadow-zinc-900/10">
      <div className="flex items-center gap-2 border-b border-zinc-800 px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" aria-hidden />
        <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" aria-hidden />
        <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" aria-hidden />
        <span className="ml-2 truncate text-xs text-zinc-400">app.vizionality.com</span>
        {label && (
          <span className="ml-auto shrink-0 rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs font-medium text-zinc-200">
            {label}
          </span>
        )}
      </div>
      <div ref={box} className="relative overflow-hidden" style={{ aspectRatio: `${width} / ${height}` }}>
        {/* The screen underneath, and the same image (fetched once) on top, revealed by the sweep. The top layer
            stays hidden until the script runs, so without it, or with reduced motion, the screen just shows. */}
        {image({ "data-base": "" }, true)}
        <div
          data-sweep=""
          aria-hidden
          className="invisible absolute inset-0"
          style={{
            maskImage: MASK,
            WebkitMaskImage: MASK,
            maskSize: "100% 300%",
            WebkitMaskSize: "100% 300%",
            maskRepeat: "no-repeat",
            WebkitMaskRepeat: "no-repeat",
            maskPosition: "0% 100%",
            WebkitMaskPosition: "0% 100%",
          }}
        >
          {image({}, false)}
        </div>
        {cursor?.length ? (
          <>
            <span
              data-ripple=""
              aria-hidden
              className="pointer-events-none absolute left-0 top-0 h-10 w-10 rounded-full border-2 border-green-400 opacity-0"
            />
            <span
              data-dot=""
              aria-hidden
              className="pointer-events-none absolute left-0 top-0 h-5 w-5 rounded-full bg-white/85 opacity-0 shadow-[0_0_14px_4px_rgba(255,255,255,0.35)] blur-[1.5px]"
            />
          </>
        ) : null}
      </div>
    </figure>
  );
}
