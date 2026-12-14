"use client";

import { api } from "@/lib/client-scope";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Check, Loader2, Sparkles } from "lucide-react";
import type { Suggestion } from "@/lib/key-event-suggestions";
import { hasRole, useMe } from "@/lib/use-me";

type Data = { events: { name: string; count: number }[]; keyEvents: string[]; suggestions: Suggestion[] };
// needsEdit: Google hasn't let the app mark key events with the client's login.
type MarkError = { text: string; needsEdit: boolean; login: string | null };

// What happened in Google after Allow in Google (the OAuth callback's ?ga4=).
const CONSENT: Record<string, { ok: boolean; text: string }> = {
  edit_allowed: { ok: true, text: "Google allowed it. Click Mark as key event again to mark the event." },
  edit_missing: {
    ok: false,
    text: "Google wasn't given permission, so nothing changed. To try again, click Mark as key event and allow it when Google asks.",
  },
  edit_other_login: {
    ok: false,
    text: "You chose a Google account other than the one this client's Google Analytics uses, so nothing changed. Click Mark as key event again and choose that account when Google asks.",
  },
  edit_error: { ok: false, text: "Something went wrong in Google, so nothing changed. Try again." },
};

// Shown when the property has no key events: its own events that look like
// conversions, each markable as a GA4 key event in one click.
export function KeyEventSuggestions({ startDate, endDate }: { startDate: string; endDate: string }) {
  const url = api(`/api/ga4/key-events?startDate=${startDate}&endDate=${endDate}`);
  const [state, setState] = useState<{ url: string; data: Data | null; error: string | null } | null>(null);
  const [marking, setMarking] = useState<string | null>(null);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [markError, setMarkError] = useState<MarkError | null>(null);
  const [showAll, setShowAll] = useState(false);
  // Marking: analysts and up (the server checks too). Allowing it in Google
  // adds to a Google login, which only admins do.
  const me = useMe();
  const canMark = hasRole(me, "analyst");
  const canAllow = hasRole(me, "admin");
  const pathname = usePathname();
  // Read once when the card opens; taken out of the address below, so a
  // reload doesn't say it again. The event is never marked from the address:
  // the person clicks Mark again.
  const [consent, setConsent] = useState(() =>
    typeof window === "undefined" ? null : (CONSENT[new URLSearchParams(window.location.search).get("ga4") ?? ""] ?? null)
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.get("ga4")?.startsWith("edit_")) return;
    params.delete("ga4");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    fetch(url, { signal: ac.signal })
      .then(async (r) => {
        const d = await r.json();
        setState(r.ok ? { url, data: d, error: null } : { url, data: null, error: d.error ?? "Couldn't load events." });
      })
      .catch(() => !ac.signal.aborted && setState({ url, data: null, error: "Couldn't load events." }));
    return () => ac.abort();
  }, [url]);

  async function mark(name: string) {
    setMarking(name);
    setMarkError(null);
    setConsent(null);
    const r = await fetch(api("/api/ga4/key-events"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ eventName: name }),
    }).catch(() => null);
    const d = await r?.json().catch(() => ({}));
    setMarking(null);
    if (!r?.ok) {
      setMarkError({
        text: d?.error ?? "Couldn't mark it as a key event.",
        needsEdit: d?.code === "needs_edit",
        login: typeof d?.login === "string" ? d.login : null,
      });
    } else setMarked((m) => new Set(m).add(name));
  }

  if (!state || state.url !== url) {
    return <p className="flex items-center gap-2 py-4 text-sm text-zinc-400"><Loader2 size={14} className="animate-spin" /> Looking at your events…</p>;
  }
  if (!state.data) return <p className="py-4 text-sm text-zinc-500">{state.error}</p>;
  const { suggestions, events, keyEvents } = state.data;
  const shown = showAll ? suggestions : suggestions.slice(0, 5);

  return (
    <div className="rounded-lg border border-green-200 bg-green-50/40 p-4">
      <p className="flex items-center gap-1.5 text-sm font-semibold text-zinc-800">
        <Sparkles className="h-4 w-4 text-green-600" /> Suggested key events
      </p>
      <p className="mt-1 text-xs text-zinc-500">
        {keyEvents.length === 0
          ? "No key events are marked on this property, so there are no conversions to report."
          : `None of your key events (${keyEvents.join(", ")}) happened in this range.`}{" "}
        These events from your site look like conversions. Marking one counts it from now on (GA4 doesn&apos;t apply
        it to past data).{canMark ? "" : " An analyst or admin on your team can mark them."}
      </p>
      {consent && (
        <p
          role="status"
          className={`mt-3 rounded-md border px-3 py-2 text-xs ${
            consent.ok ? "border-green-200 bg-white text-green-800" : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          {consent.text}
        </p>
      )}
      {suggestions.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-600">
          None of your {events.length} events look like a conversion yet. Set up an event for your main goal (for example
          a <code className="rounded bg-zinc-100 px-1">generate_lead</code> on a thank-you page or form submit) in Google
          Tag Manager, then mark it here.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-green-100">
          {shown.map((s) => {
            const done = marked.has(s.name);
            return (
              <li key={s.name} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-medium text-zinc-800">
                    <code className="truncate">{s.name}</code>
                    <span className={`rounded px-1.5 text-[11px] font-medium ${s.strength === "strong" ? "bg-green-100 text-green-700" : "bg-zinc-100 text-zinc-600"}`}>
                      {s.strength === "strong" ? "Recommended" : "Worth considering"}
                    </span>
                  </p>
                  <p className="text-xs text-zinc-500">{s.reason} {s.count.toLocaleString("en-US")} in this range.</p>
                </div>
                {canMark && (
                  <button
                    type="button"
                    onClick={() => mark(s.name)}
                    disabled={done || marking !== null}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                      done ? "text-green-700" : "bg-green-600 text-white hover:bg-green-700 disabled:opacity-60"
                    }`}
                  >
                    {done ? <><Check className="h-3.5 w-3.5" /> Marked</> : marking === s.name ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Mark as key event"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {suggestions.length > 5 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-1 text-xs font-medium text-green-700 hover:underline">
          {showAll ? "Show fewer" : `Show all ${suggestions.length}`}
        </button>
      )}
      {markError &&
        (markError.needsEdit ? (
          <div role="alert" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
            <p className="font-medium">Google needs to allow this once</p>
            <p className="mt-1">
              {"Marking a key event changes a setting in Google Analytics, so Google asks "}
              {markError.login ? <strong className="font-medium">{markError.login}</strong> : "this client's Google login"}
              {" to allow it first. The app asks for that alone and changes nothing else in Google Analytics."}
            </p>
            {canAllow ? (
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <a
                  href={api(`/api/ga4/oauth/start?edit=1&next=${encodeURIComponent(pathname)}`)}
                  className="inline-flex rounded-md bg-green-600 px-2.5 py-1.5 font-medium text-white hover:bg-green-700"
                >
                  Allow in Google
                </a>
                <span>You come back here afterwards; then mark the event again.</span>
              </p>
            ) : (
              <p className="mt-1">Only an admin can allow it: ask an admin on your team to click Mark as key event here.</p>
            )}
          </div>
        ) : (
          <p className="mt-2 text-xs text-red-600">{markError.text}</p>
        ))}
    </div>
  );
}
