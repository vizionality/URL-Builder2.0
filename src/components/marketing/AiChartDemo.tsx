"use client";

import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";

// The dashboard's "ask AI for a chart" (components/dashboard/DragParts.tsx, GapSlot), acted out for the landing
// page in the same dark window frame as ProductShot. Drawn in code rather than captured, so the typing and the chart
// drawing in are real motion: a soft dot clicks "or ask AI for a chart", the request is typed, the dot clicks Create
// chart, and a conversion rate line chart fills the empty space. The numbers are invented sample data, with no
// organization named. It plays once it scrolls into view and repeats after a pause; with reduced motion it shows the
// finished chart, still (as it does before it plays).

const REQUEST = "create a line chart showing the conversion rate";
const GREEN = "#12b795";

// The scene is drawn at this size and scaled to the frame's width, so the dot's positions are in these units.
const W = 760;
const H = 480;

// Where the dot waits, off the bottom right; it then goes to the parts marked data-target.
const REST_AT = { x: W - 40, y: H + 40 };

type Stage = "idle" | "form" | "creating" | "chart";

// Invented monthly conversion rates (key event rate, %), a steady climb with a dip or two.
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const RATES = [2.1, 2.3, 2.2, 2.6, 2.5, 2.9, 3.1, 2.8, 3.3, 3.2, 3.6, 3.8];

// The chart's plot area inside its card (card units).
const PLOT = { x: 40, y: 16, w: 366, h: 150 };
const Y_MAX = 4;
const point = (i: number) => ({
  x: PLOT.x + (i / (RATES.length - 1)) * PLOT.w,
  y: PLOT.y + PLOT.h - (RATES[i] / Y_MAX) * PLOT.h,
});
const LINE = RATES.map(
  (_, i) => `${i ? "L" : "M"}${point(i).x.toFixed(1)} ${point(i).y.toFixed(1)}`,
).join(" ");
const AREA = `${LINE} L${PLOT.x + PLOT.w} ${PLOT.y + PLOT.h} L${PLOT.x} ${PLOT.y + PLOT.h} Z`;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function AiChartDemo() {
  const frame = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLSpanElement>(null);
  const ripple = useRef<HTMLSpanElement>(null);
  const [scale, setScale] = useState(1);
  // It starts on the finished chart: what shows before it plays, without the script, and with reduced motion.
  const [stage, setStage] = useState<Stage>("chart");
  const [typed, setTyped] = useState(REQUEST);
  const [drawn, setDrawn] = useState(true);

  // Fit the scene to the frame's width.
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const fit = () => setScale(node.clientWidth / W);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let stopped = false;

    // The centre of a part of the scene (data-target), in scene units.
    const target = (name: string) => {
      const el = scene.current?.querySelector<HTMLElement>(
        `[data-target="${name}"]`,
      );
      const box = scene.current?.getBoundingClientRect();
      if (!el || !box || !box.width) return REST_AT;
      const r = el.getBoundingClientRect();
      const k = box.width / W;
      return {
        x: (r.left + r.width / 2 - box.left) / k,
        y: (r.top + r.height / 2 - box.top) / k,
      };
    };

    const move = async (
      to: { x: number; y: number },
      ms: number,
      opacity = 1,
    ) => {
      const d = dot.current;
      if (!d) return;
      d.style.transition = `transform ${ms}ms cubic-bezier(0.45, 0, 0.2, 1), opacity 400ms ease`;
      d.style.transform = `translate(${to.x}px, ${to.y}px) translate(-50%, -50%)`;
      d.style.opacity = String(opacity);
      await wait(ms);
    };
    const click = async (at: { x: number; y: number }) => {
      const d = dot.current;
      const r = ripple.current;
      if (!d || !r) return;
      const place = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
      d.animate(
        [
          { transform: `${place} scale(1)` },
          { transform: `${place} scale(0.75)` },
          { transform: `${place} scale(1)` },
        ],
        {
          duration: 360,
          easing: "ease-out",
        },
      );
      r.animate(
        [
          { transform: `${place} scale(0.5)`, opacity: 0.8 },
          { transform: `${place} scale(1.8)`, opacity: 0 },
        ],
        { duration: 900, delay: 120, easing: "ease-out" },
      );
      await wait(380);
    };

    const run = async () => {
      while (!stopped) {
        setStage("idle");
        setTyped("");
        setDrawn(false);
        const d = dot.current;
        if (d) {
          d.style.transition = "none";
          d.style.transform = `translate(${REST_AT.x}px, ${REST_AT.y}px) translate(-50%, -50%)`;
          d.style.opacity = "0";
        }
        await wait(700);
        if (stopped) return;
        const ask = target("ask");
        await move(ask, 1100);
        await click(ask);
        if (stopped) return;
        setStage("form");
        await wait(500);
        for (let i = 1; i <= REQUEST.length && !stopped; i++) {
          setTyped(REQUEST.slice(0, i));
          await wait(REQUEST[i - 1] === " " ? 70 : 42);
        }
        await wait(400);
        if (stopped) return;
        const create = target("create");
        await move(create, 800);
        await click(create);
        if (stopped) return;
        setStage("creating");
        await move(REST_AT, 900, 0);
        await wait(500);
        if (stopped) return;
        setStage("chart");
        await wait(60);
        setDrawn(true);
        await wait(6500);
      }
    };

    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          seen.disconnect();
          void run();
        }
      },
      { threshold: 0.35 },
    );
    seen.observe(node);
    return () => {
      stopped = true;
      seen.disconnect();
    };
  }, []);

  return (
    <figure
      role="img"
      aria-label="In a VizionIQ dashboard, someone clicks “or ask AI for a chart” in an empty space, types “create a line chart showing the conversion rate” and clicks Create chart. A line chart of the conversion rate by month appears in the space."
      className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-900 shadow-xl shadow-zinc-900/10"
    >
      <div
        className="flex items-center gap-2 border-b border-zinc-800 px-4 py-2.5"
        aria-hidden
      >
        <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
        <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
        <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
        <span className="ml-2 truncate text-xs text-zinc-400">
          app.vizionality.com
        </span>
      </div>
      <div
        ref={frame}
        aria-hidden
        className="relative overflow-hidden bg-zinc-50"
        style={{ aspectRatio: `${W} / ${H}` }}
      >
        <div
          className="absolute left-0 top-0 origin-top-left"
          ref={scene}
          style={{ width: W, height: H, transform: `scale(${scale})` }}
        >
          <Scene stage={stage} typed={typed} drawn={drawn} />
          <span
            ref={ripple}
            className="pointer-events-none absolute left-0 top-0 h-10 w-10 rounded-full border-2 border-green-400 opacity-0"
          />
          <span
            ref={dot}
            className="pointer-events-none absolute left-0 top-0 h-5 w-5 rounded-full bg-zinc-900/45 opacity-0 shadow-[0_0_12px_4px_rgba(255,255,255,0.6)] ring-2 ring-white blur-[0.5px]"
          />
        </div>
      </div>
    </figure>
  );
}

// The dashboard: its header, three numbers, a chart already there and the empty space.
function Scene({
  stage,
  typed,
  drawn,
}: {
  stage: Stage;
  typed: string;
  drawn: boolean;
}) {
  return (
    <div className="flex h-full flex-col gap-4 p-6 text-left">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-lg font-semibold text-zinc-900">Dashboard</p>
          <p className="text-xs text-zinc-500">GA4 performance overview</p>
        </div>
        <div className="flex gap-1.5 text-xs">
          <span className="rounded-md border border-zinc-200 bg-white px-2.5 py-1 font-medium text-zinc-700">
            Google Analytics
          </span>
          <span className="rounded-md px-2.5 py-1 text-zinc-500">
            AI Overview
          </span>
          <span className="rounded-md px-2.5 py-1 text-zinc-500">
            Google Ads
          </span>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-4">
        {[
          ["Sessions", "12,480", "+8.2%"],
          ["Key events", "402", "+14.6%"],
          ["Engagement rate", "61.3%", "+2.1%"],
        ].map(([label, value, change]) => (
          <div
            key={label}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-3 shadow-sm"
          >
            <p className="text-xs text-zinc-500">{label}</p>
            <p className="mt-1 text-xl font-semibold text-zinc-900">{value}</p>
            <p className="text-xs font-medium text-green-700">
              {change} vs last period
            </p>
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-4">
        <div className="flex flex-col rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
          <p className="text-sm font-semibold text-zinc-900">
            Users by channel
          </p>
          <div className="mt-4 flex-1 space-y-3">
            {[
              ["Organic Search", 92],
              ["Direct", 64],
              ["Paid Search", 47],
              ["Email", 28],
              ["Organic Social", 19],
            ].map(([name, pct]) => (
              <div key={name as string}>
                <div className="flex justify-between text-xs text-zinc-600">
                  <span>{name}</span>
                </div>
                <div className="mt-1 h-2.5 rounded-full bg-zinc-100">
                  <div
                    className="h-2.5 rounded-full"
                    style={{ width: `${pct}%`, background: GREEN }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
        {stage === "chart" ? (
          <ConversionChart drawn={drawn} />
        ) : (
          <EmptySpace stage={stage} typed={typed} />
        )}
      </div>
    </div>
  );
}

// The empty space, as GapSlot shows it: its links, then the request form.
function EmptySpace({ stage, typed }: { stage: Stage; typed: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-zinc-300 bg-zinc-50/50 px-4 text-center">
      {stage === "idle" ? (
        <>
          <p className="text-sm text-zinc-500">
            Empty space. Drag a widget here
          </p>
          <p className="text-sm font-medium text-green-700">
            or open Customize
          </p>
          <p
            data-target="ask"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-green-700"
          >
            <Sparkles size={14} /> or ask AI for a chart
          </p>
        </>
      ) : (
        <div className="w-full max-w-sm space-y-2 text-left">
          <p className="text-sm font-medium text-zinc-700">
            Describe the chart
          </p>
          <div className="flex min-h-[38px] w-full items-center rounded-md border border-green-500 bg-white px-3 py-2 text-sm text-zinc-900">
            {typed ? (
              <span>{typed}</span>
            ) : (
              <span className="text-zinc-400">
                e.g. conversion rate on a line chart
              </span>
            )}
            {stage === "form" && (
              <span className="ml-px inline-block h-4 w-px animate-pulse bg-zinc-900" />
            )}
          </div>
          <div className="flex items-center gap-2">
            <span
              data-target="create"
              className={`inline-flex items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white ${
                stage === "creating" ? "opacity-60" : ""
              }`}
            >
              <Sparkles size={14} />
              {stage === "creating" ? "Creating…" : "Create chart"}
            </span>
            <span className="text-sm text-zinc-500">Cancel</span>
          </div>
          <p className="text-xs text-zinc-400">
            VizionIQ picks from the dashboard&apos;s charts and metrics; the
            numbers come from GA4.
          </p>
        </div>
      )}
    </div>
  );
}

// The chart that fills the space: the key event rate (conversion rate) by month, drawn left to right.
function ConversionChart({ drawn }: { drawn: boolean }) {
  return (
    <div
      className="flex flex-col rounded-xl border border-zinc-200 bg-white p-4 shadow-sm"
      style={{ transition: "opacity 400ms ease", opacity: drawn ? 1 : 0.4 }}
    >
      <p className="text-sm font-semibold text-zinc-900">Conversion rate</p>
      <p className="text-xs text-zinc-500">Key event rate, by month</p>
      <svg viewBox="0 0 420 190" className="mt-2 w-full flex-1">
        {[0, 1, 2, 3, 4].map((v) => {
          const y = PLOT.y + PLOT.h - (v / Y_MAX) * PLOT.h;
          return (
            <g key={v}>
              <line
                x1={PLOT.x}
                x2={PLOT.x + PLOT.w}
                y1={y}
                y2={y}
                stroke="#f1f5f4"
              />
              <text
                x={PLOT.x - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="#a1a1aa"
              >
                {v}%
              </text>
            </g>
          );
        })}
        {MONTHS.map((m, i) =>
          i % 2 === 0 ? (
            <text
              key={m}
              x={point(i).x}
              y={PLOT.y + PLOT.h + 16}
              textAnchor="middle"
              fontSize="10"
              fill="#a1a1aa"
            >
              {m}
            </text>
          ) : null,
        )}
        <path
          d={AREA}
          fill={GREEN}
          style={{
            opacity: drawn ? 0.15 : 0,
            transition: "opacity 900ms ease 900ms",
          }}
        />
        <path
          d={LINE}
          fill="none"
          stroke={GREEN}
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray="1"
          style={{
            strokeDashoffset: drawn ? 0 : 1,
            transition:
              "stroke-dashoffset 1600ms cubic-bezier(0.33, 0, 0.2, 1)",
          }}
        />
        <g
          style={{
            opacity: drawn ? 1 : 0,
            transition: "opacity 300ms ease 1500ms",
          }}
        >
          <circle
            cx={point(RATES.length - 1).x}
            cy={point(RATES.length - 1).y}
            r="4"
            fill="white"
            stroke={GREEN}
            strokeWidth="2.5"
          />
          <text
            x={point(RATES.length - 1).x - 8}
            y={point(RATES.length - 1).y - 10}
            textAnchor="end"
            fontSize="11"
            fontWeight="600"
            fill="#18181b"
          >
            3.8%
          </text>
        </g>
      </svg>
    </div>
  );
}
