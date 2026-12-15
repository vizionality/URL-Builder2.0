"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, Loader2 } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { api, useClientPath, useClientSlug } from "@/lib/client-scope";
import { hasRole, useMe } from "@/lib/use-me";
import { DONATION_MIGRATION } from "@/lib/main-result";
import { ORG_TYPES, PROFILE_MIGRATION, SECTORS, setupProgress, type OrgProfile, type OrgType, type SetupStep } from "@/lib/onboarding";

type Data = {
  client: { name: string; domain: string | null };
  profile: OrgProfile;
  profileSetup: boolean;
  donationEvent: string | null;
  donationSetup: boolean;
  steps: SetupStep[];
};

const button = "inline-flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50";
const secondary = "inline-flex items-center rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50";

// Onboarding page: what kind of organization the client is, then each setup
// step with whether it's done and a link to where it's done.
export function Onboarding() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(api("/api/onboarding"), { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Couldn't load the setup.");
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the setup.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load on open
    void load();
  }, [load]);

  const progress = data ? setupProgress(data.steps) : null;
  return (
    <>
      <Header title="Onboarding" subtitle={data ? `Set up ${data.client.name}` : "Set up this client"} />
      <main className="flex-1 space-y-6 px-4 py-6 sm:px-6">
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {!data && !error && (
          <div className="flex items-center gap-2 py-16 text-zinc-400">
            <Loader2 size={18} className="animate-spin" />
            <span className="text-sm">Loading…</span>
          </div>
        )}
        {data && progress && (
          <>
            <Card
              title="Setup checklist"
              description={`${progress.done} of ${progress.total} required steps done. Optional steps add more, and can wait.`}
            >
              <div className="mb-4 h-2 overflow-hidden rounded-full bg-zinc-100" aria-hidden>
                <div className="h-full bg-green-500" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
              </div>
              <ol className="divide-y divide-zinc-100">
                {data.steps.map((s) => (
                  <Step key={s.id} s={s} />
                ))}
              </ol>
            </Card>
            <ProfileCard key={JSON.stringify(data.profile)} profile={data.profile} setup={data.profileSetup} onSaved={load} />
            {data.profile.main === "nonprofit" && (
              <DonationCard key={data.donationEvent ?? ""} event={data.donationEvent} setup={data.donationSetup} onSaved={load} />
            )}
          </>
        )}
      </main>
    </>
  );
}

function Step({ s }: { s: SetupStep }) {
  const to = useClientPath();
  const href = s.href.startsWith("#") ? s.href : s.scoped ? to(s.href) : s.href;
  return (
    <li className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0">
      {s.done ? (
        <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-green-600" aria-label="Done" />
      ) : (
        <Circle size={20} className="mt-0.5 shrink-0 text-zinc-300" aria-label="Not done" />
      )}
      <div className="min-w-0 flex-1">
        <p className="font-medium text-zinc-900">
          {s.title}
          {s.optional && <span className="ml-2 rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-normal text-zinc-600">Optional</span>}
        </p>
        <p className="mt-0.5 text-sm text-zinc-600">{s.text}</p>
      </div>
      {!s.done &&
        (href.startsWith("#") ? (
          <a href={href} className={secondary}>
            {s.action}
          </a>
        ) : (
          <Link href={href} className={secondary}>
            {s.action}
          </Link>
        ))}
    </li>
  );
}

function ProfileCard({ profile, setup, onSaved }: { profile: OrgProfile; setup: boolean; onSaved: () => Promise<void> }) {
  const me = useMe();
  const canEdit = hasRole(me, "admin");
  const slug = useClientSlug();
  const [types, setTypes] = useState<OrgType[]>(profile.types);
  const [main, setMain] = useState<OrgType | null>(profile.main);
  const [sector, setSector] = useState<string>(profile.sector ?? "");
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const toggle = (id: OrgType) => {
    const next = types.includes(id) ? types.filter((t) => t !== id) : [...types, id];
    setTypes(next);
    if (!next.includes(main as OrgType)) setMain(next[0] ?? null);
    else if (!main) setMain(id);
  };

  const save = async () => {
    setSaving(true);
    setNote(null);
    try {
      const r = await fetch("/api/clients", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, profile: { types, main, sector: sector || null } }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "Couldn't save it.");
      setNote({ ok: true, text: "Saved." });
      await onSaved();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't save it." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div id="profile" className="scroll-mt-6">
      <Card
        title="About the organization"
        description="Pick every type that fits and mark the main one. A nonprofit gets the Google Ad Grants steps, and Claude suggests campaigns to suit in Campaign Plans."
      >
        {!setup && <p className="mb-3 text-sm text-zinc-600">An admin needs to run supabase/migrations/{PROFILE_MIGRATION} in Supabase to save this.</p>}
        <fieldset disabled={!canEdit || !setup} className="space-y-2">
          <legend className="sr-only">Organization type</legend>
          {ORG_TYPES.map((t) => (
            <div key={t.id} className="flex flex-wrap items-center gap-3 rounded-md border border-zinc-200 px-3 py-2">
              <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                <input type="checkbox" className="mt-1 accent-green-600" checked={types.includes(t.id)} onChange={() => toggle(t.id)} />
                <span>
                  <span className="block text-sm font-medium text-zinc-900">{t.label}</span>
                  <span className="block text-xs text-zinc-500">{t.text}</span>
                </span>
              </label>
              {types.includes(t.id) && types.length > 1 && (
                <label className="flex items-center gap-1.5 text-xs text-zinc-600">
                  <input type="radio" name="main" className="accent-green-600" checked={main === t.id} onChange={() => setMain(t.id)} />
                  Main
                </label>
              )}
            </div>
          ))}
          <label className="block pt-2 text-sm font-medium text-zinc-900">
            Sector
            <select
              value={sector}
              onChange={(e) => setSector(e.target.value)}
              className="mt-1 block w-full max-w-xs rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm font-normal text-zinc-900 focus:border-green-500 focus:outline-none"
            >
              <option value="">Not set</option>
              {SECTORS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        {canEdit && setup && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" onClick={save} disabled={saving || !types.length} className={button}>
              {saving && <Loader2 size={14} className="animate-spin" />}
              Save
            </button>
            {note && <span className={`text-sm ${note.ok ? "text-green-700" : "text-red-700"}`}>{note.text}</span>}
          </div>
        )}
        {!canEdit && <p className="mt-3 text-xs text-zinc-500">Only admins change this.</p>}
      </Card>
    </div>
  );
}

// A nonprofit's main result is donations: which GA4 key event counts one.
// Until it's picked, the main result stays leads (all key events).
function DonationCard({ event, setup, onSaved }: { event: string | null; setup: boolean; onSaved: () => Promise<void> }) {
  const me = useMe();
  const canEdit = hasRole(me, "admin");
  const slug = useClientSlug();
  const [value, setValue] = useState(event ?? "");
  const [keyEvents, setKeyEvents] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  // The property's key events, as suggestions (the last 90 days).
  useEffect(() => {
    if (!canEdit) return;
    const end = new Date();
    const start = new Date(end.getTime() - 90 * 86_400_000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    fetch(api(`/api/ga4/key-events?startDate=${iso(start)}&endDate=${iso(end)}`), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setKeyEvents(Array.isArray(d?.keyEvents) ? d.keyEvents.filter((k: unknown): k is string => typeof k === "string") : []))
      .catch(() => setKeyEvents([]));
  }, [canEdit]);

  const save = async () => {
    setSaving(true);
    setNote(null);
    try {
      const r = await fetch("/api/clients", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, donationEvent: value.trim() || null }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "Couldn't save it.");
      setNote({ ok: true, text: "Saved." });
      await onSaved();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Couldn't save it." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="Donations"
      description="The GA4 key event that counts as a donation. It becomes the main result on the dashboard's Main result card and in Monthly goals. Until it's set, the main result is leads (all key events)."
    >
      {!setup && <p className="mb-3 text-sm text-zinc-600">An admin needs to run supabase/migrations/{DONATION_MIGRATION} in Supabase to save this.</p>}
      <label className="block text-sm font-medium text-zinc-900">
        GA4 key event
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={!canEdit || !setup}
          list="donation-key-events"
          placeholder="donate"
          className="mt-1 block w-full max-w-xs rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm font-normal text-zinc-900 focus:border-green-500 focus:outline-none"
        />
        <datalist id="donation-key-events">
          {keyEvents.map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
      </label>
      {canEdit && setup && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={save} disabled={saving} className={button}>
            {saving && <Loader2 size={14} className="animate-spin" />}
            Save
          </button>
          {note && <span className={`text-sm ${note.ok ? "text-green-700" : "text-red-700"}`}>{note.text}</span>}
        </div>
      )}
      {!canEdit && <p className="mt-3 text-xs text-zinc-500">Only admins change this.</p>}
    </Card>
  );
}
