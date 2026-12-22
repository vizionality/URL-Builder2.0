"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { LogoMark } from "@/components/brand/LogoMark";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { OrgProfileFields } from "@/components/onboarding/OrgProfileFields";
import { EMPTY_PROFILE, type OrgProfile } from "@/lib/onboarding";

const inputClass =
  "mt-1 w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-normal text-zinc-900 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500";

// The first visit's questions: the organization's name, website, type and sector.
export function GetStarted({ slug, name: savedName, domain: savedDomain }: { slug: string; name: string; domain: string }) {
  const [name, setName] = useState(savedName);
  const [domain, setDomain] = useState(savedDomain);
  const [profile, setProfile] = useState<OrgProfile>(EMPTY_PROFILE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const r = await fetch("/api/clients", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, name, domain, profile }),
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(d.error ?? "Couldn't save it. Try again.");
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, so the sidebar reads the new answers
      window.location.assign(`/c/${encodeURIComponent(slug)}/onboarding`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save it. Try again.");
      setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-zinc-50 px-4 py-10 sm:py-14">
      <div className="mx-auto max-w-xl">
        <LogoMark className="h-10 w-10" />
        <h1 className="mt-5 text-2xl font-semibold text-zinc-900">Tell us about your organization</h1>
        <p className="mt-2 text-sm text-zinc-600">VizionIQ shows the tools and reports that fit. Next, you&apos;ll connect Google Analytics.</p>
        <form onSubmit={save} className="mt-6 space-y-5 rounded-xl border border-zinc-200 bg-white p-5 sm:p-6">
          <label className="block text-sm font-medium text-zinc-900">
            Organization name
            <input required maxLength={80} autoComplete="organization" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </label>
          <label className="block text-sm font-medium text-zinc-900">
            Website <span className="font-normal text-zinc-500">(optional)</span>
            <input maxLength={200} inputMode="url" autoComplete="url" placeholder="example.com" value={domain} onChange={(e) => setDomain(e.target.value)} className={inputClass} />
          </label>
          <div>
            <p className="text-sm font-medium text-zinc-900">What kind of organization is it?</p>
            <p className="mb-2 mt-0.5 text-sm text-zinc-500">Pick every type that fits.</p>
            <OrgProfileFields value={profile} onChange={setProfile} />
          </div>
          {error && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={saving || !name.trim() || !profile.types.length}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
          >
            {saving && <Loader2 size={14} className="animate-spin" aria-hidden />}
            Continue
          </button>
        </form>
        <SignOutButton className="mt-4 inline-flex items-center gap-2 text-sm text-zinc-500 hover:text-zinc-900 hover:underline" />
      </div>
    </main>
  );
}
