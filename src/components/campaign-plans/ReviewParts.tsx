"use client";

// Shared by the plan page's Review tab and the client's review page: a
// comment thread, what changed between two versions, and the small marker
// beside a part or line of the plan. No requests: each page sends its own
// (the review page is public and never calls the app's own routes).
import { Check, MessageSquare, MessageSquarePlus } from "lucide-react";
import { formatWhen } from "@/lib/dates";
import type { ChangeKind, PlanChange, PlanDiff, ReviewComment, Thread } from "@/lib/campaign-plan-review";

const KIND_LABELS: Record<ChangeKind, string> = { added: "Added", removed: "Removed", changed: "Changed" };
const KIND_STYLE: Record<ChangeKind, string> = {
  added: "bg-green-50 text-green-700 ring-1 ring-green-200",
  removed: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
  changed: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
};

export function Chip({ children, tone = "zinc" }: { children: React.ReactNode; tone?: "zinc" | "green" | "amber" }) {
  const style = tone === "green" ? "bg-green-50 text-green-700" : tone === "amber" ? "bg-amber-50 text-amber-800" : "bg-zinc-100 text-zinc-600";
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{children}</span>;
}

// Changes in the order the plan reads, under where they are.
export function DiffView({ diff, empty }: { diff: PlanDiff; empty: string }) {
  if (diff.changes.length === 0) return <p className="text-sm text-zinc-500">{empty}</p>;
  const groups: { key: string; path: string[]; changes: PlanChange[] }[] = [];
  for (const c of diff.changes) {
    const key = c.path.join("\n");
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.changes.push(c);
    else groups.push({ key, path: c.path, changes: [c] });
  }
  return (
    <div className="space-y-3">
      {groups.map((g, i) => (
        <div key={i}>
          <p className="text-xs font-semibold text-zinc-500 wrap-anywhere">{g.path.length ? g.path.join(" > ") : "The plan"}</p>
          <ul className="mt-1 space-y-1.5">
            {g.changes.map((c, j) => (
              <li key={j} className="text-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full px-1.5 py-px text-[11px] font-medium ${KIND_STYLE[c.kind]}`}>{KIND_LABELS[c.kind]}</span>
                  <span className="font-medium text-zinc-800">{c.what}</span>
                </div>
                {c.before && (
                  <p className="mt-0.5 whitespace-pre-wrap text-zinc-500 line-through decoration-rose-300 wrap-anywhere">
                    <span className="sr-only">Was: </span>
                    {c.before}
                  </p>
                )}
                {c.after && (
                  <p className="mt-0.5 whitespace-pre-wrap text-zinc-900 wrap-anywhere">
                    <span className="sr-only">Now: </span>
                    {c.after}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {diff.more > 0 && <p className="text-xs text-zinc-500">{`And ${diff.more.toLocaleString("en-US")} more ${diff.more === 1 ? "change" : "changes"}.`}</p>}
    </div>
  );
}

// Who wrote a comment, for the page reading it: the team sees "(client)" by
// the client's names, the client sees "(team)" by the team's.
function authorOf(c: ReviewComment, viewer: "team" | "client"): string {
  if (viewer === "team") return c.authorKind === "client" ? `${c.authorName} (client)` : c.authorName;
  return c.authorKind === "team" && c.authorName !== "The team" ? `${c.authorName} (team)` : c.authorName;
}

function CommentItem({ c, viewer, action }: { c: ReviewComment; viewer: "team" | "client"; action?: React.ReactNode }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-xs text-zinc-500">
          <span className="font-medium text-zinc-800">{authorOf(c, viewer)}</span>
          {`, ${formatWhen(c.createdAt)}`}
        </p>
        {action}
      </div>
      {c.body && <p className="mt-0.5 whitespace-pre-wrap text-sm text-zinc-800 wrap-anywhere">{c.body}</p>}
    </div>
  );
}

// A comment with its replies: where it was and what the line said then, the
// new wording suggested, and `children` (the page's buttons and reply box).
export function ThreadView({
  thread,
  viewer,
  currentVersion,
  showContext = true,
  replyAction,
  children,
}: {
  thread: Thread;
  viewer: "team" | "client";
  // The version the page shows: older comments say which they were on.
  currentVersion: number | null;
  // Off under the line itself, where the place and the line show already.
  showContext?: boolean;
  // Beside each reply (the team's Delete).
  replyAction?: (reply: ReviewComment) => React.ReactNode;
  children?: React.ReactNode;
}) {
  const { root, replies } = thread;
  const resolved = root.resolvedAt !== null;
  const older = currentVersion !== null && root.version !== currentVersion;
  return (
    <article id={`thread-${root.id}`} className={`scroll-mt-24 rounded-lg border p-3 ${resolved ? "border-zinc-200 bg-zinc-50" : "border-zinc-200 bg-white"}`}>
      {(showContext || older || resolved) && (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
          {showContext && <span className="min-w-0 wrap-anywhere">{root.context}</span>}
          {older && <Chip>{`On version ${root.version}`}</Chip>}
          {root.appliedAt ? (
            <Chip tone="green">
              <Check size={12} aria-hidden /> Wording accepted
            </Chip>
          ) : (
            resolved && <Chip>Resolved</Chip>
          )}
        </div>
      )}
      {showContext && root.quote && (
        <blockquote className="mb-2 line-clamp-3 whitespace-pre-wrap border-l-2 border-zinc-300 pl-2 text-sm text-zinc-600 wrap-anywhere">{root.quote}</blockquote>
      )}
      <CommentItem c={root} viewer={viewer} />
      {root.suggestion && (
        <div className="mt-2 rounded-md border border-green-200 bg-green-50 px-3 py-2">
          <p className="text-xs font-medium text-green-800">Suggested wording</p>
          <p className="mt-0.5 whitespace-pre-wrap text-sm text-zinc-900 wrap-anywhere">{root.suggestion}</p>
        </div>
      )}
      {replies.length > 0 && (
        <ol className="mt-2 space-y-2 border-l-2 border-zinc-100 pl-3">
          {replies.map((r) => (
            <li key={r.id}>
              <CommentItem c={r} viewer={viewer} action={replyAction?.(r)} />
            </li>
          ))}
        </ol>
      )}
      {children}
    </article>
  );
}

// The marker beside a part or line: how many comments it has, or (where the
// reader can comment) a button to add one.
export function NoteMarker({
  count,
  label,
  onClick,
  canAdd,
  active = false,
}: {
  count: number;
  label: string;
  onClick: () => void;
  canAdd: boolean;
  active?: boolean;
}) {
  if (count === 0 && !canAdd) return null;
  const Icon = count === 0 ? MessageSquarePlus : MessageSquare;
  const text = count === 0 ? `Comment on ${label}` : `${count} ${count === 1 ? "comment" : "comments"} on ${label}`;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={text}
      aria-expanded={canAdd ? active : undefined}
      title={text}
      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium ${
        count > 0 ? "bg-amber-50 text-amber-800 hover:bg-amber-100" : active ? "bg-zinc-100 text-zinc-700" : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
      }`}
    >
      <Icon size={14} aria-hidden />
      {count > 0 && count}
    </button>
  );
}
