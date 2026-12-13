"use client";

// The Bulk Builder's Social posts project: posts marked as posted in Content
// (their tagged links as they went out, read-only, newest first), then rows
// the team adds for posts made elsewhere, with a Posted date and the live
// post's link (both in the Posted column, which keeps the table narrower).
import { useState } from "react";
import Link from "next/link";
import { Check, ExternalLink, Loader2, SquarePen, Trash2 } from "lucide-react";
import { useClientPath } from "@/lib/client-scope";
import { PLATFORMS, UTM_MEDIUM, checkPostUrl, type ContentPost } from "@/lib/content";
import { localToday } from "@/lib/dates";
import { reusesPostContent, type TakenContents } from "@/lib/social-posts";
import type { BulkProject, BulkRow, UtmOptions } from "@/lib/types";
import { LinkCell, RowInputCells, cellInputClass } from "./RowCells";

const COLUMNS = 8;

function formatDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function GroupRow({ children }: { children: React.ReactNode }) {
  return (
    <tr className="border-b border-zinc-200 bg-zinc-50">
      <th colSpan={COLUMNS} scope="colgroup" className="px-2 py-2 text-left text-xs font-semibold text-zinc-700">
        {children}
      </th>
    </tr>
  );
}

function NoteRow({ children }: { children: React.ReactNode }) {
  return (
    <tr className="border-b border-zinc-100">
      <td colSpan={COLUMNS} className="px-2 py-5 text-center text-sm text-zinc-500">
        {children}
      </td>
    </tr>
  );
}

export function SocialPostsTable({
  posts,
  loading,
  error,
  onRetry,
  rows,
  options,
  taken,
  copiedId,
  onCopyUrl,
  onUpdate,
  onDelete,
  projects,
  onCopyTo,
}: {
  posts: ContentPost[];
  // Nothing loaded from Content yet.
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  // The rows added here.
  rows: BulkRow[];
  options: UtmOptions;
  taken: TakenContents;
  copiedId: string | null;
  onCopyUrl: (id: string, url: string) => void;
  onUpdate: (id: string, patch: Partial<BulkRow>) => void;
  onDelete: (id: string) => void;
  // The other projects, for Copy to project.
  projects: BulkProject[];
  onCopyTo: (post: ContentPost, project: BulkProject) => void;
}) {
  const to = useClientPath();
  const [copiedTo, setCopiedTo] = useState<{ id: string; name: string } | null>(null);
  const today = localToday();

  function copyTo(post: ContentPost, projectId: string) {
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    onCopyTo(post, project);
    setCopiedTo({ id: post.id, name: project.name });
    setTimeout(() => setCopiedTo((c) => (c?.id === post.id ? null : c)), 2500);
  }

  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b border-zinc-200 text-left text-xs font-medium text-zinc-500">
          <th className="px-2 py-2">Posted</th>
          <th className="px-2 py-2">Website URL</th>
          <th className="px-2 py-2">UTM Source</th>
          <th className="px-2 py-2">UTM Medium</th>
          <th className="px-2 py-2">UTM Campaign</th>
          <th className="px-2 py-2">UTM Content</th>
          <th className="px-2 py-2">Generated URL</th>
          <th className="px-2 py-2 text-right">Actions</th>
        </tr>
      </thead>
      <tbody>
        <GroupRow>
          From Content{posts.length ? ` (${posts.length})` : ""}
          <span className="ml-2 font-normal text-zinc-500">Marked as posted there, with the tagged link that went out.</span>
        </GroupRow>
        {error && !posts.length ? (
          <NoteRow>
            <span className="text-red-700">{error}</span>{" "}
            <button type="button" onClick={onRetry} className="font-medium text-green-700 hover:underline">
              Try again
            </button>
          </NoteRow>
        ) : loading ? (
          <NoteRow>
            <span className="inline-flex items-center gap-2">
              <Loader2 size={14} className="animate-spin" aria-hidden /> Loading posts from Content…
            </span>
          </NoteRow>
        ) : posts.length === 0 ? (
          <NoteRow>
            No posts yet. When a post is marked as posted in{" "}
            <Link href={to("/content")} className="font-medium text-green-700 hover:underline">
              Content
            </Link>
            , its tagged link shows here.
          </NoteRow>
        ) : (
          posts.map((p) => (
            <tr key={p.id} className="border-b border-zinc-100 align-top">
              <td className="px-2 py-3">
                <span className="whitespace-nowrap text-zinc-900">{formatDay(p.postedAt)}</span>
                <span className="mt-1 block w-max rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800">From Content</span>
                {p.postUrl && (
                  <a href={p.postUrl} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-green-700 hover:underline">
                    View post <ExternalLink size={13} aria-hidden />
                  </a>
                )}
              </td>
              <td className="max-w-56 break-all px-2 py-3 text-zinc-700">{p.linkUrl}</td>
              <td className="px-2 py-3 text-zinc-700">{PLATFORMS[p.platform].utmSource}</td>
              <td className="px-2 py-3 text-zinc-700">{UTM_MEDIUM}</td>
              <td className="break-all px-2 py-3 font-mono text-xs text-zinc-700">{p.campaign}</td>
              <td className="break-all px-2 py-3 font-mono text-xs text-zinc-700">{p.utmContent}</td>
              <LinkCell url={p.link} copied={copiedId === p.id} onCopy={() => onCopyUrl(p.id, p.link)} />
              <td className="px-2 py-3">
                <div className="flex flex-col items-end gap-1.5">
                  <Link
                    href={to(`/content?draft=${encodeURIComponent(p.id)}`)}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    <SquarePen size={13} aria-hidden /> Open in Content
                  </Link>
                  {projects.length > 0 && (
                    <select
                      aria-label={`Copy the link to a project (${p.utmContent})`}
                      value=""
                      onChange={(e) => copyTo(p, e.target.value)}
                      className="w-36 rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-700"
                    >
                      <option value="">Copy to project…</option>
                      {projects.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {copiedTo?.id === p.id && (
                    <span role="status" className="inline-flex items-center gap-1 text-xs font-medium text-green-700">
                      <Check size={12} aria-hidden /> Copied to {copiedTo.name}
                    </span>
                  )}
                </div>
              </td>
            </tr>
          ))
        )}

        <GroupRow>
          Added here{rows.length ? ` (${rows.length})` : ""}
          <span className="ml-2 font-normal text-zinc-500">Posts made outside Content: add a row for each.</span>
        </GroupRow>
        {rows.length === 0 ? (
          <NoteRow>No rows yet. Click &ldquo;Add Row&rdquo; for a post made outside Content, or &ldquo;Import&rdquo; for a list of them.</NoteRow>
        ) : (
          rows.map((row) => {
            const live = checkPostUrl(row.postUrl ?? "");
            const liveId = `live-${row.id}`;
            return (
              <tr key={row.id} className="border-b border-zinc-100 align-top">
                <td className="px-2 py-3">
                  <div className="flex min-w-44 flex-col gap-1.5">
                    <input
                      type="date"
                      aria-label="Posted"
                      value={row.postedAt ?? ""}
                      max={today}
                      onChange={(e) => onUpdate(row.id, { postedAt: e.target.value })}
                      className={cellInputClass}
                    />
                    <div className="flex items-center gap-1.5">
                      <input
                        type="url"
                        inputMode="url"
                        aria-label="Live post link"
                        placeholder="Live post link"
                        value={row.postUrl ?? ""}
                        onChange={(e) => onUpdate(row.id, { postUrl: e.target.value })}
                        aria-invalid={!live.ok}
                        aria-describedby={!live.ok ? liveId : undefined}
                        className={cellInputClass}
                      />
                      {live.ok && live.url && (
                        <a href={live.url} target="_blank" rel="noopener noreferrer" aria-label="Open the live post" className="shrink-0 rounded-md border border-zinc-200 p-1.5 text-zinc-500 hover:bg-zinc-50 hover:text-zinc-700">
                          <ExternalLink size={16} />
                        </a>
                      )}
                    </div>
                    {!live.ok && (
                      <p id={liveId} className="max-w-52 text-[11px] leading-4 text-red-700">
                        {live.error}
                      </p>
                    )}
                  </div>
                </td>
                <RowInputCells row={row} options={options} reused={reusesPostContent(row, taken)} onChange={(patch) => onUpdate(row.id, patch)} />
                <LinkCell url={row.generatedUrl} copied={copiedId === row.id} onCopy={() => onCopyUrl(row.id, row.generatedUrl)} />
                <td className="px-2 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => onDelete(row.id)}
                    aria-label="Delete row"
                    className="rounded-md border border-zinc-200 p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 size={16} />
                  </button>
                </td>
              </tr>
            );
          })
        )}
      </tbody>
    </table>
  );
}
