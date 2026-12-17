"use client";

// The checklist under a draft: what the app measured (length, the opening
// line, words to avoid, hashtags, the tagged link, placeholders, markdown),
// plus Claude's read of which messaging pillars the draft expresses.
import { AlertTriangle, CheckCircle2, Sparkles, XCircle } from "lucide-react";
import { checkSummary, type CheckItem, type CheckLevel } from "@/lib/content";

const ICON: Record<CheckLevel, React.ReactNode> = {
  ok: <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-green-600" aria-label="Pass" />,
  warn: <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" aria-label="Warning" />,
  fail: <XCircle size={16} className="mt-0.5 shrink-0 text-rose-600" aria-label="To fix" />,
};

const TONE: Record<CheckLevel, string> = {
  ok: "bg-green-50 text-green-800 ring-green-200",
  warn: "bg-amber-50 text-amber-800 ring-amber-200",
  fail: "bg-rose-50 text-rose-800 ring-rose-200",
};

export function SummaryBadge({ items }: { items: CheckItem[] }) {
  const s = checkSummary(items);
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${TONE[s.level]}`}>{s.label}</span>;
}

export function DraftChecklist({
  items,
  pillars,
  brandPillars,
  pending = false,
  pillarsNote,
}: {
  items: CheckItem[];
  // Claude's read (null: not known, e.g. a draft written here).
  pillars: string[] | null;
  brandPillars: string[];
  pending?: boolean;
  pillarsNote?: string;
}) {
  if (pending) {
    return <p className="rounded-lg border border-dashed border-zinc-200 px-3 py-4 text-sm text-zinc-500">The checklist runs once the draft is written.</p>;
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-900">Checklist</h3>
        <SummaryBadge items={items} />
      </div>
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-2 text-sm">
            {ICON[i.level]}
            <span className="min-w-0">
              <span className="text-zinc-900">{i.label}</span>
              {i.detail && <span className="block break-words text-xs text-zinc-500">{i.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
      {brandPillars.length > 0 && pillars && (
        <div className="rounded-md bg-zinc-50 px-3 py-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-zinc-600">
            <Sparkles size={13} className="text-violet-500" aria-hidden />
            {"Messaging pillars (VizionIQ's read)"}
          </p>
          {pillars.length ? (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {pillars.map((p) => (
                <span key={p} className="rounded-full bg-white px-2 py-0.5 text-xs text-zinc-700 ring-1 ring-zinc-200">
                  {p}
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-1 text-xs text-zinc-500">None of the brand&apos;s pillars come through clearly.</p>
          )}
          {pillarsNote && <p className="mt-1.5 text-[11px] text-zinc-500">{pillarsNote}</p>}
        </div>
      )}
    </div>
  );
}
