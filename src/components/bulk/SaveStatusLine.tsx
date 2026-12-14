"use client";

import { AlertTriangle, Loader2, Save } from "lucide-react";
import { waitingHere, type SaveStatus } from "@/lib/storage-merge";

// Why changes didn't reach the account, in the person's words.
function notSavedText(status: Extract<SaveStatus, { state: "refused" | "gave_up" }>): string {
  if (status.state === "gave_up") {
    return "Not saved yet: the app couldn't save your changes. They're kept in this browser: try again in a moment.";
  }
  if (status.status === 413) {
    return "Not saved: this client's Bulk Builder is too large to save. Your changes are kept in this browser: delete rows or projects you no longer need, and they save with that.";
  }
  if (status.status === 401) {
    return "Not saved: you're signed out. Your changes are kept in this browser: sign in again in another tab, then try again.";
  }
  return `Not saved. ${status.message || "The account refused the change."}`;
}

// Whether the Bulk Builder's changes reached the account: saving, saved (when)
// or not, and why, with Try again for changes kept in this browser.
export function SaveStatusLine({ status, onRetry }: { status: SaveStatus | null; onRetry: () => void }) {
  if (!status) return null;
  if (status.state === "saving") {
    return (
      <p role="status" className="mt-2 flex items-center gap-1.5 text-xs font-medium text-zinc-500">
        <Loader2 size={14} className="animate-spin" aria-hidden />
        Saving…
      </p>
    );
  }
  if (status.state === "saved") {
    const at = new Date(status.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });
    return (
      <p role="status" className="mt-2 flex items-center gap-1.5 text-xs font-medium text-green-600">
        <Save size={14} aria-hidden />
        Saved at {at}
      </p>
    );
  }
  return (
    <div role="alert" className="mt-2 flex max-w-xl flex-wrap items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{notSavedText(status)}</span>
      {waitingHere(status) && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100"
        >
          Try again
        </button>
      )}
    </div>
  );
}
