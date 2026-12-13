"use client";

// Shared by the Campaign Plans pages: platform chips, status badges, character
// counters and the small pieces the plan and its editors repeat.
import { Check, CircleAlert, Clock, CornerUpLeft, Flag, Play, TriangleAlert } from "lucide-react";
import { PLATFORMS, typeLabel, type Platform } from "@/lib/campaign-plan-specs";
import { STATUS_LABELS, charCount, type PlanStatus } from "@/lib/campaign-plans";
import type { PlanIssue } from "@/lib/campaign-plan-checks";

export { CopyButton, Sheet, inputClass, labelClass, primaryButton, secondaryButton, selectClass, sendJson } from "@/components/content/ui";

export const textareaClass =
  "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-green-500 focus:outline-none";
export const iconButton = "inline-flex items-center justify-center rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-40";
export const smallButton =
  "inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";

// Each platform keeps its color; the name always shows beside it.
const PLATFORM_DOT: Record<Platform, string> = {
  google: "bg-blue-600",
  meta: "bg-violet-600",
  linkedin: "bg-cyan-700",
  microsoft: "bg-orange-500",
  other: "bg-zinc-400",
};

export function PlatformChip({ platform, type, count }: { platform: Platform; type?: string; count?: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700">
      <span className={`h-2 w-2 shrink-0 rounded-full ${PLATFORM_DOT[platform]}`} aria-hidden />
      {type ? typeLabel(platform, type) : PLATFORMS[platform].label}
      {count !== undefined && <span className="text-zinc-500">{count}</span>}
    </span>
  );
}

const STATUS_STYLE: Record<PlanStatus, { className: string; Icon: typeof Check | null }> = {
  draft: { className: "bg-zinc-100 text-zinc-600", Icon: null },
  with_client: { className: "bg-amber-50 text-amber-800 ring-1 ring-amber-200", Icon: Clock },
  changes_requested: { className: "bg-rose-50 text-rose-700 ring-1 ring-rose-200", Icon: CornerUpLeft },
  approved: { className: "bg-green-50 text-green-700 ring-1 ring-green-200", Icon: Check },
  live: { className: "bg-sky-50 text-sky-700 ring-1 ring-sky-200", Icon: Play },
  ended: { className: "bg-zinc-100 text-zinc-500 ring-1 ring-zinc-200", Icon: Flag },
};

export function PlanStatusBadge({ status }: { status: PlanStatus }) {
  const { className, Icon } = STATUS_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>
      {Icon && <Icon size={12} aria-hidden />}
      {STATUS_LABELS[status]}
    </span>
  );
}

// "27/30", red past the limit and amber past a recommended length.
export function CharCounter({ text, limit, recommended }: { text: string; limit: number | null; recommended?: number }) {
  const n = charCount(text);
  const max = limit ?? recommended ?? null;
  const over = limit !== null && n > limit;
  const long = !over && recommended !== undefined && n > recommended;
  return (
    <span
      className={`shrink-0 tabular-nums text-xs ${over ? "font-semibold text-rose-600" : long ? "font-medium text-amber-700" : "text-zinc-400"}`}
      title={over ? `Over the limit of ${limit}` : long ? `Over the recommended ${recommended}` : undefined}
    >
      {max === null ? n : `${n}/${max}`}
    </span>
  );
}

// "2 errors, 1 warning" next to a section, from the checks about it.
export function IssueCount({ issues }: { issues: PlanIssue[] }) {
  if (!issues.length) return null;
  const errors = issues.filter((i) => i.level === "error").length;
  const warnings = issues.length - errors;
  return (
    <span className="inline-flex items-center gap-2 text-xs font-medium print:hidden">
      {errors > 0 && (
        <span className="inline-flex items-center gap-1 text-rose-600">
          <CircleAlert size={13} aria-hidden />
          {errors === 1 ? "1 error" : `${errors} errors`}
        </span>
      )}
      {warnings > 0 && (
        <span className="inline-flex items-center gap-1 text-amber-700">
          <TriangleAlert size={13} aria-hidden />
          {warnings === 1 ? "1 warning" : `${warnings} warnings`}
        </span>
      )}
    </span>
  );
}

export function IssueLine({ issue }: { issue: PlanIssue }) {
  const error = issue.level === "error";
  const Icon = error ? CircleAlert : TriangleAlert;
  return (
    <p className={`flex items-start gap-1.5 text-xs ${error ? "text-rose-700" : "text-amber-800"} print:hidden`}>
      <Icon size={13} className="mt-0.5 shrink-0" aria-hidden />
      <span>
        <span className="font-medium">{issue.label}:</span> {issue.text}
      </span>
    </p>
  );
}

// A definition row in a plan section: hidden when there's nothing to show.
export function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-xs font-medium uppercase tracking-wide text-zinc-400">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-wrap text-sm text-zinc-800 wrap-anywhere">{children}</dd>
    </div>
  );
}
