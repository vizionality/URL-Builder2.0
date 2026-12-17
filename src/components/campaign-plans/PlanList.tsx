"use client";

// The Campaign Plans page (/c/<slug>/campaign-plans): the client's plans, newest
// change first, by status, with a search, where each stands with the client
// and its open comments; analysts start a new one blank or as a copy of
// another (next year's version moves its dates and the years in its title on
// a year). Above the list, what needs the person: their plans the client
// asked changes to, approved or commented on, and the launch reminders due
// (approved and live plans, for every analyst and admin), here and for other
// clients.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BellRing, ClipboardList, Loader2, MessageSquare, Plus, Search, Sparkles } from "lucide-react";
import { Header } from "@/components/Header";
import { PlanStatusBadge, PlatformChip, Sheet, inputClass, labelClass, primaryButton, secondaryButton, selectClass, sendJson } from "@/components/campaign-plans/ui";
import { BriefFields, ImportFields, OutlineProgress, UsageLine, useClaudePlanForm, useClaudeStatus, type ClaudeStatus } from "@/components/campaign-plans/PlanAi";
import { api, clientPath, useClientPath, useClientSlug } from "@/lib/client-scope";
import { formatWhen, localToday } from "@/lib/dates";
import { formatMoney } from "@/lib/google-ads-report";
import { PLAN_STATUSES, STATUS_LABELS, TITLE_CHARS, copyTitle, type PlanStatus } from "@/lib/campaign-plans";
import { planAttentionKind } from "@/lib/campaign-plan-review";
import { dateRangeText } from "@/lib/campaign-plan-text";
import { hasRole, useMe } from "@/lib/use-me";
import { usePlanAttention, type ClientPlanAttention } from "@/lib/use-plan-attention";
import type { PlanListItem } from "@/lib/campaign-plan-store";
import type { DueReminder } from "@/lib/campaign-plan-launch";

type Loaded = { plans: PlanListItem[]; max: number };
type Failed = { error: string; setup: boolean };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// "about $2,128 a month, $1,100 for the dates"
function budgetLine(p: PlanListItem): string {
  const parts: string[] = [];
  if (p.budgetMonthly !== null) parts.push(`about ${formatMoney(p.budgetMonthly, p.currency, "text")} a month`);
  if (p.budgetFlight !== null) parts.push(`${formatMoney(p.budgetFlight, p.currency, "text")} for the dates`);
  return parts.join(", ");
}

const on = (iso: string | null) => (iso ? ` on ${formatWhen(iso)}` : "");

// Where a plan stands with the client, in a few words ("" before it's sent).
function reviewLine(p: PlanListItem): string {
  if (p.sentVersion === null) return "";
  if (p.status === "with_client") return `Waiting on the client since ${formatWhen(p.sentAt)}, version ${p.sentVersion}`;
  if (p.decision && p.decidedVersion === p.sentVersion) {
    return p.decision === "approved"
      ? `Version ${p.sentVersion} approved by ${p.decidedBy ?? "the client"}${on(p.decidedAt)}`
      : `${p.decidedBy ?? "The client"} asked for changes to version ${p.sentVersion}${on(p.decidedAt)}`;
  }
  if (p.approvedVersion !== null && p.approvedVersion < p.sentVersion) {
    return `Version ${p.approvedVersion} approved, version ${p.sentVersion} sent${on(p.sentAt)}`;
  }
  return `Version ${p.sentVersion} sent${on(p.sentAt)}`;
}

// "Today: Turn on Garage_Search", "2 days late: Pause Holiday_Search".
const dueLine = (d: DueReminder) => `${d.late === 0 ? "Today" : d.late === 1 ? "1 day late" : `${d.late} days late`}: ${d.text}`;

// What a plan needs from the person: the plans they sent (the client asked
// for changes, approved it or left comments), and any plan's launch reminders
// due.
function needs(p: PlanListItem): string {
  const kind = p.sentByMe ? planAttentionKind(p) : null;
  return [
    kind === "changes" ? "changes asked" : kind === "approved" ? "approved, ready to set up" : "",
    p.sentByMe && p.newComments > 0 ? `${plural(p.newComments, "comment")} to answer` : "",
    p.due.length > 0 ? `${plural(p.due.length, "launch reminder")} due` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

// Where Needs you opens a plan: the review for changes asked and comments,
// else the launch steps.
function needsTab(p: PlanListItem): string {
  if (p.sentByMe && (p.newComments > 0 || p.status === "changes_requested")) return "?tab=review";
  return "?tab=launch";
}

export function PlanList() {
  const me = useMe();
  const canEdit = hasRole(me, "analyst");
  const to = useClientPath();
  const slug = useClientSlug();
  const attention = usePlanAttention(canEdit);
  const router = useRouter();
  const [data, setData] = useState<Loaded | Failed | null>(null);
  const [tab, setTab] = useState<"all" | PlanStatus>("all");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const claude = useClaudeStatus(canEdit);

  useEffect(() => {
    let alive = true;
    // This device's date, for the launch reminders due.
    fetch(api(`/api/campaign-plans?today=${localToday()}`))
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!alive) return;
        if (!r.ok) setData({ error: typeof d.error === "string" ? d.error : "Couldn't load the plans. Try again.", setup: d.code === "setup" });
        else setData({ plans: (d.plans as PlanListItem[]) ?? [], max: typeof d.max === "number" ? d.max : 500 });
      })
      .catch(() => alive && setData({ error: "Couldn't reach the app. Try again.", setup: false }));
    return () => {
      alive = false;
    };
  }, []);

  const plans = data && "plans" in data ? data.plans : null;
  const counts = useMemo(() => {
    const c = new Map<PlanStatus, number>();
    for (const p of plans ?? []) c.set(p.status, (c.get(p.status) ?? 0) + 1);
    return c;
  }, [plans]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (plans ?? []).filter((p) => (tab === "all" || p.status === tab) && (!q || p.title.toLowerCase().includes(q)));
  }, [plans, tab, query]);
  const atLimit = data !== null && "plans" in data && data.plans.length >= data.max;
  // The plans that need this person, and other clients' counts.
  const mine = canEdit ? (plans ?? []).filter((p) => needs(p) !== "") : [];
  const elsewhere = (attention?.clients ?? []).filter((c) => c.slug !== slug);

  return (
    <>
      <Header
        title="Campaign Plans"
        subtitle="Plan each campaign's settings, keywords and ads, check them against each platform's rules, and get them approved"
        actions={
          canEdit && plans ? (
            <button type="button" onClick={() => setCreating(true)} disabled={atLimit} className={primaryButton} title={atLimit ? "This client has the most plans it can have." : undefined}>
              <Plus size={15} aria-hidden /> New plan
            </button>
          ) : null
        }
      />
      <main className="flex-1 px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-5xl space-y-4">
          {data === null && (
            <div className="flex items-center gap-2 py-16 text-zinc-400">
              <Loader2 size={18} className="animate-spin" aria-hidden />
              <span className="text-sm">Loading…</span>
            </div>
          )}
          {data && "error" in data && (
            <p className={`rounded-lg border px-4 py-3 text-sm ${data.setup ? "border-amber-200 bg-amber-50 text-amber-900" : "border-rose-200 bg-rose-50 text-rose-800"}`}>{data.error}</p>
          )}
          {plans && <NeedsYou plans={mine} elsewhere={elsewhere} to={to} />}
          {plans && plans.length === 0 && (
            <div className="rounded-xl border border-dashed border-zinc-300 bg-white px-6 py-14 text-center">
              <ClipboardList size={28} className="mx-auto text-zinc-400" aria-hidden />
              <h2 className="mt-3 text-base font-semibold text-zinc-900">No campaign plans yet</h2>
              <p className="mx-auto mt-1 max-w-md text-sm text-zinc-500">
                A plan lays out each campaign before it goes live: settings, budget, keywords and ad text, checked against Google Ads, Meta,
                LinkedIn and Microsoft Ads limits.
              </p>
              {canEdit && (
                <button type="button" onClick={() => setCreating(true)} className={`${primaryButton} mt-5`}>
                  <Plus size={15} aria-hidden /> New plan
                </button>
              )}
            </div>
          )}
          {plans && plans.length > 0 && (
            <section className="rounded-xl border border-zinc-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center gap-3 border-b border-zinc-200 px-4 py-3">
                <h2 className="text-base font-semibold text-zinc-900">Plans</h2>
                <span className="text-xs text-zinc-500">{plural(plans.length, "plan")}</span>
                <label className="relative ml-auto w-full sm:w-64">
                  <span className="sr-only">Search plans</span>
                  <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" aria-hidden />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search plans" className={`${inputClass} pl-8`} />
                </label>
              </div>
              <div className="flex gap-1 overflow-x-auto border-b border-zinc-100 px-3 pt-1" role="group" aria-label="Status">
                {(["all", ...PLAN_STATUSES] as const)
                  .filter((s) => s === "all" || s === tab || counts.has(s))
                  .map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={tab === s}
                      onClick={() => setTab(s)}
                      className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium ${
                        tab === s ? "border-green-600 text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800"
                      }`}
                    >
                      {s === "all" ? "All" : STATUS_LABELS[s]}
                      <span className="rounded-full bg-zinc-100 px-1.5 text-xs text-zinc-600">{s === "all" ? plans.length : (counts.get(s) ?? 0)}</span>
                    </button>
                  ))}
              </div>
              {shown.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-zinc-400">No plans match.</p>
              ) : (
                <ul className="divide-y divide-zinc-100">
                  {shown.map((p) => (
                    <PlanRow key={p.id} plan={p} href={to(`/campaign-plans/${p.id}`)} />
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </main>
      {creating && plans && (
        <NewPlanSheet
          plans={plans}
          claude={claude.status}
          onUsage={claude.setUsage}
          onClose={() => setCreating(false)}
          onCreated={(id) => router.push(to(`/campaign-plans/${id}`))}
        />
      )}
    </>
  );
}

function NeedsYou({ plans, elsewhere, to }: { plans: PlanListItem[]; elsewhere: ClientPlanAttention[]; to: (path: string) => string }) {
  if (!plans.length && !elsewhere.length) return null;
  return (
    <section className="rounded-xl border border-green-200 bg-green-50/60 px-5 py-3 shadow-sm" aria-label="Needs you">
      {plans.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-zinc-900">Needs you:</span>
          {plans.map((p) => (
            <Link
              key={p.id}
              href={to(`/campaign-plans/${p.id}${needsTab(p)}`)}
              className="inline-flex min-w-0 items-center gap-1 rounded-full bg-white px-3 py-1 text-sm font-medium text-green-800 ring-1 ring-green-200 hover:bg-green-50"
            >
              <span className="min-w-0 wrap-anywhere">{`${p.title}: ${needs(p)}`}</span> <span aria-hidden>→</span>
            </Link>
          ))}
        </div>
      )}
      {elsewhere.length > 0 && (
        <p className={`text-sm text-zinc-700 ${plans.length ? "mt-2" : ""}`}>
          <span className="font-medium">Other clients:</span>{" "}
          {elsewhere.map((c, i) => (
            <span key={c.slug}>
              {i > 0 && " · "}
              <Link href={clientPath("/campaign-plans", c.slug)} className="font-medium text-green-700 hover:underline">
                {c.name}
              </Link>{" "}
              <span className="text-zinc-500">
                (
                {[
                  c.changes ? `${plural(c.changes, "plan")} with changes asked` : "",
                  c.approved ? `${plural(c.approved, "plan")} approved` : "",
                  c.comments ? `${plural(c.comments, "comment")} to answer` : "",
                  c.reminders ? `${plural(c.reminders, "launch reminder")} due` : "",
                ]
                  .filter(Boolean)
                  .join(", ")}
                )
              </span>
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

function PlanRow({ plan: p, href }: { plan: PlanListItem; href: string }) {
  const dates = dateRangeText(p.startDate, p.endDate);
  const budget = budgetLine(p);
  const review = reviewLine(p);
  const waiting = p.sentByMe && planAttentionKind(p) !== null;
  return (
    <li>
      <Link href={href} className="block px-4 py-3 hover:bg-zinc-50 focus-visible:bg-zinc-50 focus-visible:outline-none">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <span className="min-w-0 font-medium text-zinc-900 wrap-anywhere">{p.title}</span>
          <PlanStatusBadge status={p.status} />
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-500">
          {dates && <span>{dates}</span>}
          <span>{plural(p.campaignCount, "campaign")}</span>
          {budget && <span>{budget}</span>}
          <span>{`Updated ${formatWhen(p.updatedAt)}${p.updatedBy ? ` by ${p.updatedBy}` : ""}`}</span>
        </div>
        {(review || p.openComments > 0) && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {review && <span className={waiting ? "font-medium text-amber-800" : "text-zinc-600"}>{review}</span>}
            {p.openComments > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                  p.newComments > 0 ? "bg-amber-50 text-amber-800" : "bg-zinc-100 text-zinc-600"
                }`}
              >
                <MessageSquare size={12} aria-hidden />
                {`${plural(p.openComments, "open comment")}${p.newComments > 0 ? `, ${p.newComments.toLocaleString("en-US")} to answer` : ""}`}
              </span>
            )}
          </div>
        )}
        {p.due.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-xs font-medium text-amber-800">
            {p.due.slice(0, 2).map((d) => (
              <li key={d.key} className="flex items-start gap-1">
                <BellRing size={12} className="mt-0.5 shrink-0" aria-hidden />
                <span className="min-w-0 wrap-anywhere">{dueLine(d)}</span>
              </li>
            ))}
            {p.due.length > 2 && <li className="pl-4 font-normal text-amber-700">{`and ${plural(p.due.length - 2, "more reminder")}`}</li>}
          </ul>
        )}
        {p.channels.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {p.channels.map((c) => (
              <PlatformChip key={c.platform} platform={c.platform} count={c.count} />
            ))}
          </div>
        )}
      </Link>
    </li>
  );
}

type NewMode = "claude" | "import" | "blank" | "copy";

const MODES: { mode: NewMode; label: string; hint: string }[] = [
  { mode: "claude", label: "Draft with VizionIQ", hint: "From a brief, in the format of a past plan" },
  { mode: "import", label: "Import a plan", hint: "A Word document or pasted text" },
  { mode: "blank", label: "A blank plan", hint: "Type in each campaign" },
  { mode: "copy", label: "A copy of a plan", hint: "Next year's version, or a variation" },
];

const SUBMIT_LABEL: Record<NewMode, string> = { claude: "Draft the plan", import: "Import the plan", blank: "Create plan", copy: "Create plan" };

// A new plan, drafted by Claude from a brief, imported from a document, blank
// or a copy of one of `plans`; `copyOf` opens it on a copy of that plan (the
// plan page's Make a copy). Claude's options show when it's set up (`claude`).
export function NewPlanSheet({
  plans,
  copyOf,
  claude,
  onUsage,
  onClose,
  onCreated,
}: {
  plans: PlanListItem[];
  copyOf?: string;
  claude?: ClaudeStatus | null;
  onUsage?: (u: unknown) => void;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const claudeOn = !copyOf && claude?.configured === true;
  // Until someone picks, Claude's draft once it's known to be set up.
  const [picked, setPicked] = useState<NewMode | null>(copyOf ? "copy" : null);
  const mode: NewMode = picked ?? (claudeOn ? "claude" : "blank");
  const [title, setTitle] = useState("");
  // A copy's title follows the plan picked until someone types their own.
  const [titleEdited, setTitleEdited] = useState(false);
  const [subtitle, setSubtitle] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [from, setFrom] = useState(copyOf ?? plans[0]?.id ?? "");
  const [nextYear, setNextYear] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useClaudePlanForm(claudeOn, plans);
  const source = plans.find((p) => p.id === from) ?? null;
  const shownTitle = mode === "copy" && !titleEdited ? (source ? copyTitle(source.title, nextYear) : "") : title;
  const modes = MODES.filter((m) => (m.mode === "claude" || m.mode === "import" ? claudeOn : m.mode === "copy" ? plans.length > 0 : true));

  async function create() {
    if (mode === "claude" || mode === "import") {
      setBusy(true);
      setError(null);
      // Budgets in the currency of the client's latest plan (USD for the first).
      const r = await form.submit(mode, plans[0]?.currency, onUsage ?? (() => {}));
      if (!r.ok) {
        setBusy(false);
        return setError(r.error);
      }
      return onCreated(r.id);
    }
    const t = shownTitle.trim();
    if (!t) return setError("Give the plan a title.");
    if (mode === "blank" && start && end && end < start) return setError("The end date is before the start date.");
    if (mode === "copy" && !source) return setError("Pick the plan to copy.");
    setBusy(true);
    setError(null);
    // A blank plan budgets in the currency of the client's latest plan (USD for the first).
    const body =
      mode === "blank" ? { title: t, subtitle, startDate: start || null, endDate: end || null, currency: plans[0]?.currency } : { title: t, from, nextYear };
    const r = await sendJson("POST", "/api/campaign-plans", body);
    if (!r.ok) {
      setBusy(false);
      return setError(r.error);
    }
    onCreated((r.data.plan as { id: string }).id);
  }

  return (
    <Sheet
      titleId="new-plan-title"
      title={copyOf ? "Make a copy" : "New campaign plan"}
      onClose={onClose}
      busy={busy}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {error && (
            <p className="mr-auto text-sm text-rose-700" role="alert">
              {error}
            </p>
          )}
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButton}>
            Cancel
          </button>
          <button type="button" onClick={create} disabled={busy || form.reading} className={primaryButton}>
            {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}
            {SUBMIT_LABEL[mode]}
          </button>
        </div>
      }
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        {form.progress && (mode === "claude" || mode === "import") && <OutlineProgress names={form.progress} mode={mode} />}
        <fieldset disabled={busy} className="min-w-0 space-y-5">
          {modes.length > 1 && (
            <fieldset>
              <legend className={labelClass}>Start from</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {modes.map((m) => (
                  <button
                    key={m.mode}
                    type="button"
                    aria-pressed={mode === m.mode}
                    onClick={() => {
                      setPicked(m.mode);
                      setError(null);
                    }}
                    className={`rounded-lg border px-3 py-2 text-left ${
                      mode === m.mode ? "border-green-600 bg-green-50 ring-1 ring-green-600" : "border-zinc-200 bg-white hover:bg-zinc-50"
                    }`}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-900">
                      {(m.mode === "claude" || m.mode === "import") && <Sparkles size={14} className="text-green-700" aria-hidden />}
                      {m.label}
                    </span>
                    <span className="block text-xs text-zinc-500">{m.hint}</span>
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {mode === "claude" && <BriefFields form={form} plans={plans} />}
          {mode === "import" && <ImportFields form={form} />}
          {(mode === "claude" || mode === "import") && (
            <div className="space-y-1">
              <p className="text-xs text-zinc-500">
                {mode === "claude"
                  ? "VizionIQ outlines the plan first: campaigns, ad groups and budgets, to check before it writes each ad group's keywords and ads. Takes up to a minute."
                  : "VizionIQ reads the plan's campaigns and ad groups first; its keywords and ads come next, on the plan itself. Takes up to a minute."}
              </p>
              <UsageLine usage={claude?.usage} />
            </div>
          )}

          {mode === "copy" && (
            <div className="space-y-3">
              <div className={copyOf ? "hidden" : undefined}>
                <label htmlFor="plan-from" className={labelClass}>
                  Plan to copy
                </label>
                <select id="plan-from" value={from} onChange={(e) => setFrom(e.target.value)} className={`${selectClass} w-full`}>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                      {p.startDate || p.endDate ? ` (${dateRangeText(p.startDate, p.endDate)})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-start gap-2 text-sm text-zinc-700">
                <input type="checkbox" checked={nextYear} onChange={(e) => setNextYear(e.target.checked)} className="mt-0.5 h-4 w-4 accent-green-600" />
                <span>
                  {"Next year's version: move its dates and the years in its title a year later"}
                  <span className="block text-xs text-zinc-500">Everything else is copied as it is, ready to edit. The copy starts as a draft.</span>
                </span>
              </label>
            </div>
          )}

          {(mode === "blank" || mode === "copy") && (
            <div>
              <label htmlFor="plan-title" className={labelClass}>
                Title
              </label>
              <input
                id="plan-title"
                value={shownTitle}
                maxLength={TITLE_CHARS}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleEdited(true);
                }}
                placeholder="Tax Free Week 2027"
                className={inputClass}
                autoComplete="off"
              />
            </div>
          )}

          {mode === "blank" && (
            <>
              <div>
                <label htmlFor="plan-subtitle" className={labelClass}>
                  Subtitle (optional)
                </label>
                <input id="plan-subtitle" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder="Google Ads and Meta" className={inputClass} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="plan-start" className={labelClass}>
                    Starts (optional)
                  </label>
                  <input id="plan-start" type="date" min="2000-01-01" max="2100-12-31" value={start} onChange={(e) => setStart(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label htmlFor="plan-end" className={labelClass}>
                    Ends (optional)
                  </label>
                  <input id="plan-end" type="date" min="2000-01-01" max="2100-12-31" value={end} onChange={(e) => setEnd(e.target.value)} className={inputClass} />
                </div>
              </div>
              <p className="text-xs text-zinc-500">Campaigns, budgets and ads come next, on the plan itself.</p>
            </>
          )}
        </fieldset>
      </form>
    </Sheet>
  );
}
