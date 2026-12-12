"use client";

// Shared by the Content page's parts: buttons, copy, requests, the side sheet
// and the platform marks.
import { useEffect, useRef, useState } from "react";
import { Check, Clock, Copy, CornerUpLeft, Send, X } from "lucide-react";
import { api } from "@/lib/client-scope";
import { STATUS_LABELS, type DraftStatus, type Platform } from "@/lib/content";

export const primaryButton =
  "inline-flex items-center justify-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50";
export const secondaryButton =
  "inline-flex items-center justify-center gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50";
export const selectClass =
  "max-w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none";
export const inputClass =
  "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-green-500 focus:outline-none";
export const labelClass = "mb-1 block text-xs font-medium text-zinc-600";

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt("Copy this:", text);
    return false;
  }
}

export function CopyButton({ text, label, children, disabled, primary }: { text: string; label: string; children?: React.ReactNode; disabled?: boolean; primary?: boolean }) {
  const [copied, setCopied] = useState(false);
  const small = !children;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }
      }}
      className={
        small
          ? "inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
          : primary
            ? primaryButton
            : secondaryButton
      }
      aria-label={label}
    >
      {copied ? <Check size={14} className={primary ? "text-white" : "text-green-600"} aria-hidden /> : <Copy size={14} aria-hidden />}
      {copied ? "Copied" : (children ?? "Copy")}
    </button>
  );
}

export type SendResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: string; status: number; data: Record<string, unknown> };

export async function sendJson(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body: unknown): Promise<SendResult> {
  try {
    const r = await fetch(api(path), { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) return { ok: false, error: typeof d.error === "string" ? d.error : "Something went wrong. Try again.", status: r.status, data: d };
    return { ok: true, data: d };
  } catch {
    return { ok: false, error: "Couldn't reach the app. Try again.", status: 0, data: {} };
  }
}

export function useEscape(onClose: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, enabled]);
}

export function when(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// A panel from the right (full width on phones). The page behind it should be
// inert while it's open.
export function Sheet({
  titleId,
  title,
  subtitle,
  onClose,
  busy = false,
  children,
  footer,
}: {
  titleId: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose: () => void;
  busy?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEscape(onClose, !busy);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 border-b border-zinc-200 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="truncate text-base font-semibold text-zinc-900">
              {title}
            </h2>
            {subtitle && <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">{subtitle}</div>}
          </div>
          <button ref={closeRef} type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="border-t border-zinc-200 bg-white px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

// Simplified platform marks (lucide has none).
export function PlatformMark({ platform, size = 16 }: { platform: Platform; size?: number }) {
  if (platform === "linkedin") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
        <rect width="24" height="24" rx="4" fill="#0A66C2" />
        <path
          fill="#fff"
          d="M7.1 9.5H4.5V18h2.6V9.5zM5.8 5.3a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM18.5 13.3c0-2.4-1.3-3.9-3.4-3.9-1.2 0-2 .6-2.4 1.3V9.5h-2.5V18h2.6v-4.3c0-1.1.4-1.9 1.4-1.9.9 0 1.3.7 1.3 1.9V18h2.6v-4.7z"
        />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <circle cx="12" cy="12" r="12" fill="#1877F2" />
      <path fill="#fff" d="M13.4 24v-8.4h2.8l.4-3.3h-3.2v-2.1c0-.9.3-1.6 1.6-1.6h1.7V5.7c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.4H7.2v3.3H10V24h3.4z" />
    </svg>
  );
}

const STATUS_STYLE: Record<DraftStatus, { className: string; Icon: typeof Check | null }> = {
  draft: { className: "bg-zinc-100 text-zinc-600", Icon: null },
  in_review: { className: "bg-amber-50 text-amber-800 ring-1 ring-amber-200", Icon: Clock },
  changes_requested: { className: "bg-rose-50 text-rose-700 ring-1 ring-rose-200", Icon: CornerUpLeft },
  approved: { className: "bg-green-50 text-green-700 ring-1 ring-green-200", Icon: Check },
  posted: { className: "bg-sky-50 text-sky-700 ring-1 ring-sky-200", Icon: Send },
};

export function StatusBadge({ status }: { status: DraftStatus }) {
  const { className, Icon } = STATUS_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>
      {Icon && <Icon size={12} aria-hidden />}
      {STATUS_LABELS[status]}
    </span>
  );
}

// Desktop or phone, for where "see more" falls.
export function ViewToggle({ value, onChange }: { value: "desktop" | "phone"; onChange: (v: "desktop" | "phone") => void }) {
  return (
    <div className="inline-flex rounded-md border border-zinc-200 bg-white p-0.5 text-xs" role="group" aria-label="Preview size">
      {(["desktop", "phone"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`rounded px-2 py-1 font-medium ${value === v ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-50"}`}
        >
          {v === "desktop" ? "Desktop" : "Phone"}
        </button>
      ))}
    </div>
  );
}
