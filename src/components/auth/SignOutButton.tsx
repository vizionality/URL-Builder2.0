"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { clearBuilderData, hasUnsavedBuilderChanges, settleSaves } from "@/lib/storage";

export function SignOutButton({ className }: { className?: string }) {
  const [loading, setLoading] = useState(false);

  async function handleSignOut() {
    setLoading(true);
    // Saves under way finish first; changes that still haven't saved ask.
    await settleSaves(3000);
    if (
      hasUnsavedBuilderChanges() &&
      !window.confirm("Some of your changes haven't saved to your account yet. Sign out anyway? They'll be lost.")
    ) {
      setLoading(false);
      return;
    }
    // Nothing of this account's stays in the browser for whoever signs in
    // next: the builder data kept here, and what this tab kept for itself (a
    // plan's imported document, a new client's draft).
    clearBuilderData();
    try {
      window.sessionStorage.clear();
    } catch {}
    try {
      await createClient().auth.signOut();
    } finally {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, so nothing of this session stays in the page either
      window.location.assign("/sign-in");
    }
  }

  return (
    <button
      type="button"
      onClick={handleSignOut}
      disabled={loading}
      className={
        className ??
        "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-60"
      }
    >
      <LogOut size={16} />
      {loading ? "Signing out…" : "Sign out"}
    </button>
  );
}
