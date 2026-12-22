"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { PLAN_PRICES, tiersFor, type Interval, type PaidPlan } from "@/lib/plans";
import { DEMO_URL } from "@/lib/trial";

// The three plans side by side, with a monthly or yearly switch: on the locked page and on Billing before the account
// has a plan. `highlight` marks the plan that opens what the person was trying to reach. Each card books a demo;
// `action` replaces that for Essentials and Pro (a Subscribe button, or a note), and Managed always books a demo.
export function PlanCards({
  highlight,
  action,
  current,
  nonprofit = false,
}: {
  highlight?: PaidPlan | "managed" | null;
  action?: (plan: PaidPlan, interval: Interval) => React.ReactNode | null;
  current?: string | null;
  // The account has a nonprofit client: only then do the cards name the nonprofit tools.
  nonprofit?: boolean;
}) {
  const [interval, setPeriod] = useState<Interval>("month");
  return (
    <div>
      <div className="flex justify-center">
        <div role="group" aria-label="Billing period" className="inline-flex rounded-lg border border-zinc-200 bg-white p-1 text-sm">
          {(["month", "year"] as const).map((i) => (
            <button
              key={i}
              type="button"
              aria-pressed={interval === i}
              onClick={() => setPeriod(i)}
              className={`rounded-md px-3 py-1.5 font-medium ${interval === i ? "bg-green-600 text-white" : "text-zinc-600 hover:bg-zinc-50"}`}
            >
              {i === "month" ? "Monthly" : "Yearly: 2 months free"}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-3">
        {tiersFor(nonprofit).map((t) => {
          const marked = highlight === t.id;
          const paid = t.id === "managed" ? null : t.id;
          const own = paid && action ? action(paid, interval) : null;
          return (
            <div
              key={t.id}
              className={`flex flex-col rounded-xl border bg-white p-5 text-left shadow-sm ${marked ? "border-green-500 ring-1 ring-green-500" : "border-zinc-200"}`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-zinc-900">{t.name}</h3>
                {current === t.id && <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600">Your plan</span>}
              </div>
              <p className="mt-1 text-sm text-zinc-500">{t.blurb}</p>
              <p className="mt-4 text-zinc-900">
                {paid ? (
                  <>
                    <span className="text-3xl font-semibold">
                      ${(interval === "year" ? PLAN_PRICES[paid].year : PLAN_PRICES[paid].month).toLocaleString("en-US")}
                    </span>
                    <span className="text-sm text-zinc-500"> / {interval === "year" ? "year" : "month"}</span>
                  </>
                ) : (
                  <span className="text-3xl font-semibold">Custom</span>
                )}
              </p>
              <ul className="mt-4 flex-1 space-y-2 text-sm text-zinc-700">
                {t.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check size={16} className="mt-0.5 shrink-0 text-green-600" aria-hidden />
                    {f}
                  </li>
                ))}
              </ul>
              <div className="mt-5">
                {own ?? (
                  <a
                    href={`${DEMO_URL}?plan=${t.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className={`inline-flex w-full items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold ${
                      marked ? "bg-green-600 text-white hover:bg-green-700" : "border border-zinc-200 text-zinc-700 hover:bg-zinc-50"
                    }`}
                  >
                    Book a demo
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
