"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ClipboardList,
  FileText,
  Loader2,
  Megaphone,
  Plug,
  Search,
  Share2,
  ShieldAlert,
  SquarePen,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import {
  ACTIVITY_GROUPS,
  ACTIVITY_MAX_PAGE,
  activityCsvRows,
  groupByDay,
  groupLabel,
  type ActivityEntry,
  type ActivityGroup,
} from "@/lib/activity";
import { addDays, localToday } from "@/lib/dates";
import { downloadCsv } from "@/lib/csv";

type Person = { id: string; email: string };
type ClientItem = { slug: string; name: string };
type Lists = { people: Person[]; clients: ClientItem[] };
type Loaded = { key: string; params: string; entries: ActivityEntry[]; nextBefore: number | null };
type Failure = { key: string; kind: "forbidden" | "setup" | "error"; message: string };

// The most an Export writes (pages of ACTIVITY_MAX_PAGE).
const EXPORT_MAX = 5000;

const GROUP_ICON: Record<ActivityGroup, LucideIcon> = {
  team: UsersRound,
  sources: Plug,
  ads: Megaphone,
  clients: Users,
  sharing: Share2,
  bots: ShieldAlert,
  reports: FileText,
  content: SquarePen,
  plans: ClipboardList,
};

const selectClass =
  "min-w-0 rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500";
const secondaryButton =
  "inline-flex items-center gap-1.5 rounded-md border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60";

// The request's filters: client ("" every client and the account, "account"
// the account alone, else a client's slug), type, person and search.
function filterParams(client: string, group: string, person: string, q: string): string {
  const p = new URLSearchParams();
  if (client === "account") p.set("account", "1");
  else if (client) p.set("client", client);
  if (group) p.set("group", group);
  if (person) p.set("person", person);
  if (q) p.set("q", q);
  return p.toString();
}

const withParam = (params: string, extra: string) => `/api/activity?${params ? `${params}&` : ""}${extra}`;

class LoadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null
  ) {
    super(message);
  }
}

async function readPage(url: string, signal?: AbortSignal): Promise<{ entries: ActivityEntry[]; nextBefore: number | null } & Partial<Lists>> {
  const r = await fetch(url, { signal, cache: "no-store" });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d || !Array.isArray(d.entries)) {
    const message = typeof d?.error === "string" ? d.error : "Couldn't load the activity. Try again.";
    throw new LoadError(message, r.status, typeof d?.code === "string" ? d.code : null);
  }
  return d;
}

function failureOf(err: unknown, key: string): Failure {
  if (err instanceof LoadError && err.status === 403) return { key, kind: "forbidden", message: "Only admins can see the activity log." };
  if (err instanceof LoadError && err.code === "setup") return { key, kind: "setup", message: err.message };
  return { key, kind: "error", message: err instanceof LoadError ? err.message : "Couldn't load the activity. Try again." };
}

// "Today", "Yesterday", or "Thursday, December 10, 2026", for a local day.
function dayHeading(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, -1)) return "Yesterday";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

const dayOf = (iso: string) => localToday(new Date(iso));
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
// The Export's time, where the reader is: "2026-12-10 14:05".
function csvTime(iso: string): string {
  const d = new Date(iso);
  return `${localToday(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// Who changed what across the account: team access, Google logins and data
// sources, Google Ads pauses, the bot filter, sharing, goals, reports and the
// Media Library. Admins and the owner.
export default function ActivityPage() {
  const [client, setClient] = useState("");
  const [group, setGroup] = useState("");
  const [person, setPerson] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [lists, setLists] = useState<Lists | null>(null);
  const [more, setMore] = useState<{ key: string; state: "loading" | "error" } | null>(null);
  const [exporting, setExporting] = useState<"busy" | "capped" | "error" | null>(null);
  const listsAsked = useRef(false);

  // Search waits for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim().toLowerCase()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const params = useMemo(() => filterParams(client, group, person, q), [client, group, person, q]);
  const key = `${params}#${retry}`;

  useEffect(() => {
    const ctrl = new AbortController();
    // The people and clients to filter by come with the first page.
    const askLists = !listsAsked.current;
    readPage(withParam(params, `limit=50${askLists ? "&people=1" : ""}`), ctrl.signal)
      .then((d) => {
        if (askLists && d.people && d.clients) {
          listsAsked.current = true;
          setLists({ people: d.people, clients: d.clients });
        }
        setLoaded({ key, params, entries: d.entries, nextBefore: d.nextBefore });
        setFailure(null);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setFailure(failureOf(err, key));
      });
    return () => ctrl.abort();
  }, [key, params]);

  async function loadMore() {
    if (!loaded || loaded.nextBefore === null) return;
    const { key: forKey, params: forParams, nextBefore } = loaded;
    setMore({ key: forKey, state: "loading" });
    try {
      const d = await readPage(withParam(forParams, `limit=50&before=${nextBefore}`));
      setLoaded((cur) => (cur && cur.key === forKey ? { ...cur, entries: [...cur.entries, ...d.entries], nextBefore: d.nextBefore } : cur));
      setMore(null);
    } catch {
      setMore({ key: forKey, state: "error" });
    }
  }

  // Every entry the filters match, newest first, up to EXPORT_MAX.
  async function exportCsv() {
    if (exporting === "busy") return;
    setExporting("busy");
    try {
      const all: ActivityEntry[] = [];
      let before: number | null = null;
      let capped = false;
      do {
        const d = await readPage(withParam(params, `limit=${ACTIVITY_MAX_PAGE}${before !== null ? `&before=${before}` : ""}`));
        all.push(...d.entries);
        before = d.nextBefore;
        if (all.length >= EXPORT_MAX) {
          capped = before !== null || all.length > EXPORT_MAX;
          break;
        }
      } while (before !== null);
      downloadCsv("activity.csv", activityCsvRows(all.slice(0, EXPORT_MAX), csvTime));
      setExporting(capped ? "capped" : null);
    } catch {
      setExporting("error");
    }
  }

  const today = localToday();
  const current = loaded && loaded.key === key ? loaded : null;
  const shownFailure = failure && failure.key === key ? failure : null;
  const filtered = Boolean(client || group || person || q);
  const days = useMemo(() => (current ? groupByDay(current.entries, dayOf) : []), [current]);
  const moreState = more && current && more.key === current.key ? more.state : null;

  function clearFilters() {
    setClient("");
    setGroup("");
    setPerson("");
    setSearch("");
    setQ("");
  }

  let body: React.ReactNode;
  if (shownFailure?.kind === "forbidden") {
    body = <p className="text-sm text-zinc-600">{shownFailure.message}</p>;
  } else if (shownFailure?.kind === "setup") {
    body = <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{shownFailure.message}</p>;
  } else if (shownFailure) {
    body = (
      <div>
        <p className="text-sm text-red-700">{shownFailure.message}</p>
        <button type="button" onClick={() => setRetry((n) => n + 1)} className={`${secondaryButton} mt-3`}>
          Try again
        </button>
      </div>
    );
  } else if (!current) {
    body = (
      <p className="flex items-center gap-2 text-sm text-zinc-400">
        <Loader2 size={14} className="animate-spin" /> Loading…
      </p>
    );
  } else if (!current.entries.length) {
    body = filtered ? (
      <div className="py-6 text-center">
        <p className="text-sm text-zinc-500">Nothing matches these filters.</p>
        <button type="button" onClick={clearFilters} className={`${secondaryButton} mt-3`}>
          Clear filters
        </button>
      </div>
    ) : (
      <p className="py-6 text-center text-sm text-zinc-500">
        Nothing yet. Changes made from now on show here: team access, Google logins and data sources, Google Ads pauses, the
        bot filter, portal links and shared reports, goals, report summaries, the brand voice and Media Library images.
      </p>
    );
  } else {
    body = (
      <div className="space-y-6">
        {days.map(({ day, entries }) => (
          <section key={day} aria-label={dayHeading(day, today)}>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{dayHeading(day, today)}</h3>
            <ul className="mt-2 divide-y divide-zinc-100">
              {entries.map((e) => (
                <EntryRow key={e.id} entry={e} />
              ))}
            </ul>
          </section>
        ))}
        {current.nextBefore !== null && (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={loadMore} disabled={moreState === "loading"} className={secondaryButton}>
              {moreState === "loading" && <Loader2 size={14} className="animate-spin" />} Load more
            </button>
            {moreState === "error" && <p className="text-sm text-red-700">Couldn&apos;t load more. Try again.</p>}
          </div>
        )}
      </div>
    );
  }

  const ready = !shownFailure || shownFailure.kind === "error";

  return (
    <>
      <Header
        title="Activity"
        subtitle="Who changed what: team access, data sources, Google Ads pauses, the bot filter, sharing and more"
        onExport={ready ? exportCsv : undefined}
      />
      <main className="flex-1 space-y-6 px-4 py-6 sm:px-6">
        <Card>
          {ready && (
            <div className="mb-5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,16rem)_repeat(2,minmax(0,12rem))_minmax(0,1fr)]">
              <select value={client} onChange={(e) => setClient(e.target.value)} className={selectClass} aria-label="Client">
                <option value="">All clients and the account</option>
                <option value="account">Account (team, Google logins)</option>
                {lists?.clients.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select value={group} onChange={(e) => setGroup(e.target.value)} className={selectClass} aria-label="Type">
                <option value="">All types</option>
                {ACTIVITY_GROUPS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
              <select value={person} onChange={(e) => setPerson(e.target.value)} className={selectClass} aria-label="Person">
                <option value="">Everyone</option>
                {lists?.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.email}
                  </option>
                ))}
              </select>
              <label className="relative block">
                <span className="sr-only">Search</span>
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" aria-hidden />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search names, emails, terms…"
                  maxLength={100}
                  className="w-full rounded-md border border-zinc-200 bg-white py-1.5 pl-8 pr-2 text-sm text-zinc-900 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500"
                />
              </label>
            </div>
          )}
          {exporting === "busy" && (
            <p className="mb-4 flex items-center gap-2 text-sm text-zinc-500">
              <Loader2 size={14} className="animate-spin" /> Preparing the export…
            </p>
          )}
          {exporting === "capped" && (
            <p className="mb-4 text-sm text-zinc-500">The export has the newest {EXPORT_MAX.toLocaleString("en-US")} entries. Narrow the filters for older ones.</p>
          )}
          {exporting === "error" && <p className="mb-4 text-sm text-red-700">Couldn&apos;t export the activity. Try again.</p>}
          {body}
        </Card>
        <p className="text-xs text-zinc-400">
          Entries are kept for 2 years. Content drafts and dashboard layouts keep their own history: a draft&apos;s History on the
          Content page, and the History tab in a dashboard&apos;s Customize panel.
        </p>
      </main>
    </>
  );
}

function EntryRow({ entry }: { entry: ActivityEntry }) {
  const Icon = entry.group ? GROUP_ICON[entry.group] : FileText;
  const meta = [entry.actor, entry.client?.name ?? "Account", groupLabel(entry.group)];
  return (
    <li className="flex gap-3 py-3">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-500" aria-hidden>
        <Icon size={14} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm text-zinc-800">{entry.text}</p>
        {/* The dot stays with the word before it, so a wrapped line never starts with one. */}
        <p className="mt-0.5 break-words text-xs text-zinc-400">{meta.join(" · ")}</p>
      </div>
      <time dateTime={entry.at} title={new Date(entry.at).toLocaleString()} className="shrink-0 pt-0.5 text-xs tabular-nums text-zinc-400">
        {timeOf(entry.at)}
      </time>
    </li>
  );
}
