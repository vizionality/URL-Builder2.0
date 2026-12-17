"use client";

// How a post reads in the feed: the platform's frame, the text up to about
// where "see more" cuts in, links and hashtags in blue and placeholders marked.
// A look-alike for checking the text, not the platform's exact rendering.
import { useState } from "react";
import { Globe, Link2, MessageCircle, Repeat2, Send, Share2, ThumbsUp } from "lucide-react";
import { PLATFORMS, foldPreview, previewSegments, urlsIn, type Platform } from "@/lib/content";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0][0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "")).toUpperCase();
}

function Text({ text }: { text: string }) {
  return (
    <>
      {previewSegments(text).map((s, i) =>
        s.kind === "text" ? (
          <span key={i}>{s.text}</span>
        ) : s.kind === "placeholder" ? (
          <mark key={i} className="rounded bg-amber-100 px-0.5 text-amber-900">
            {s.text}
          </mark>
        ) : (
          <span key={i} className={`font-medium text-[#0A66C2] ${s.kind === "link" ? "break-all" : ""}`}>
            {s.text}
          </span>
        )
      )}
    </>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function PostPreview({
  platform,
  text,
  name,
  headline,
  view,
  streaming = false,
}: {
  platform: Platform;
  // The post as it's copied (tagged link filled in).
  text: string;
  name: string;
  headline: string;
  view: "desktop" | "phone";
  streaming?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const fold = foldPreview(text, platform, view);
  const shown = expanded || streaming ? text : fold.shown;
  const link = urlsIn(text)[0] ?? null;
  const spec = PLATFORMS[platform];
  const li = platform === "linkedin";
  const more = li ? "see more" : "See more";

  return (
    // light-island: the preview keeps the networks' own light look in dark mode.
    <div className={`light-island w-full ${view === "phone" ? "max-w-[360px]" : "max-w-[555px]"} rounded-lg border border-zinc-200 bg-white text-zinc-900 shadow-sm`}>
      <div className="flex items-start gap-2 px-3 pt-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center ${li ? "rounded-full bg-[#0A66C2]/10 text-[#0A66C2]" : "rounded-full bg-[#1877F2]/10 text-[#1877F2]"} text-sm font-semibold`}
          aria-hidden
        >
          {initials(name)}
        </span>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-sm font-semibold">{name || "Your name"}</p>
          {li && headline && <p className="truncate text-xs text-zinc-500">{headline}</p>}
          <p className="mt-0.5 flex items-center gap-1 text-xs text-zinc-500">
            {li ? "Now" : "Just now"} · <Globe size={11} aria-label="Public" />
          </p>
        </div>
      </div>
      <div className={`whitespace-pre-wrap break-words px-3 pb-3 pt-2 ${li ? "text-[14px] leading-5" : "text-[15px] leading-[1.35]"}`}>
        {text ? <Text text={shown} /> : <span className="text-zinc-400">The post appears here.</span>}
        {streaming && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-zinc-400 align-text-bottom" aria-hidden />}
        {!streaming && fold.folded && !expanded && (
          <>
            {"… "}
            <button type="button" onClick={() => setExpanded(true)} className="font-medium text-zinc-500 hover:underline">
              {more}
            </button>
          </>
        )}
        {!streaming && fold.folded && expanded && (
          <>
            {" "}
            <button type="button" onClick={() => setExpanded(false)} className="font-medium text-zinc-500 hover:underline">
              {li ? "show less" : "See less"}
            </button>
          </>
        )}
      </div>
      {link && (
        <div className="mx-3 mb-3 flex items-center gap-2 rounded-md bg-zinc-50 px-3 py-2 text-xs text-zinc-500 ring-1 ring-zinc-200">
          <Link2 size={14} aria-hidden />
          <span className="truncate">{hostOf(link)}</span>
          <span className="ml-auto shrink-0">{spec.name} shows a link preview</span>
        </div>
      )}
      <div className="flex items-center justify-around border-t border-zinc-200 px-1 py-1 text-xs font-semibold text-zinc-500" aria-hidden>
        <span className="flex items-center gap-1 px-2 py-1.5">
          <ThumbsUp size={15} /> Like
        </span>
        <span className="flex items-center gap-1 px-2 py-1.5">
          <MessageCircle size={15} /> Comment
        </span>
        {li ? (
          <>
            <span className="flex items-center gap-1 px-2 py-1.5">
              <Repeat2 size={15} /> Repost
            </span>
            <span className="flex items-center gap-1 px-2 py-1.5">
              <Send size={15} /> Send
            </span>
          </>
        ) : (
          <span className="flex items-center gap-1 px-2 py-1.5">
            <Share2 size={15} /> Share
          </span>
        )}
      </div>
    </div>
  );
}

// Where the preview's "see more" comes from, in a line.
export function foldNote(platform: Platform, view: "desktop" | "phone"): string {
  const spec = PLATFORMS[platform];
  const lines = spec.foldLines ? ` or ${spec.foldLines} lines` : "";
  return `"${platform === "linkedin" ? "see more" : "See more"}" falls at about ${spec.fold[view]} characters${lines} on ${view === "phone" ? "phones" : "desktop"}. It varies by screen.`;
}
