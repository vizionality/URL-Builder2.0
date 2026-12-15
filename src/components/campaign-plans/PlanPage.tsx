"use client";

// One campaign plan (/c/<slug>/campaign-plans/<id>): the plan as it reads and
// prints, its Flow, its Checks, its client Review, its Launch steps and its
// Results (`?tab=review`, `launch` or `results` opens on one). Analysts edit
// it a section at a time (each save is checked against what
// the editor opened, so two people editing different parts never overwrite
// each other), set its status by hand and send it to the client. Every edit
// saves as it's made; Save draft (beside Send to client, and again at the end
// of the plan) checks that and says so. Print saves
// the plan as a PDF for the client: the plan only, without the app, the
// checks' notes, team notes, comments or the history.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CircleAlert, CircleCheck, CopyPlus, Loader2, Printer, Save, Send, Trash2, TriangleAlert } from "lucide-react";
import { Header } from "@/components/Header";
import { PlanDocument, PlanHistory, type PlanActions } from "@/components/campaign-plans/PlanDocument";
import { ReviewStrip, ReviewTab, SendSheet, teamNotes, usePlanReview, useVersionPlans } from "@/components/campaign-plans/PlanReview";
import { PlanFlow } from "@/components/campaign-plans/PlanFlow";
import { PlanChecks } from "@/components/campaign-plans/PlanChecks";
import { CampaignSheet, DetailsSheet, GroupSheet, type SaveOutcome } from "@/components/campaign-plans/PlanEditors";
import { NewPlanSheet } from "@/components/campaign-plans/PlanList";
import { ClaudePanel, newerRecord, useClaudeStatus } from "@/components/campaign-plans/PlanAi";
import { PickViewsProvider, usePlanPickViews } from "@/components/campaign-plans/PickImages";
import { PlanLaunch, useLaunch } from "@/components/campaign-plans/PlanLaunch";
import { PlanResults, type ResultsLoad } from "@/components/campaign-plans/PlanResults";
import { PlanStatusBadge, iconButton, primaryButton, secondaryButton, selectClass, sendJson } from "@/components/campaign-plans/ui";
import { api, useClientPath } from "@/lib/client-scope";
import { downloadCsv } from "@/lib/csv";
import { formatWhen, localToday } from "@/lib/dates";
import { hasRole, useMe } from "@/lib/use-me";
import { usePrintTitle } from "@/lib/use-print-title";
import { PLAN_STATUSES, STATUS_LABELS, duplicateCampaign, duplicateGroup, isPlanStatus, type PlanOp, type PlanStatus } from "@/lib/campaign-plans";
import { checkPlan, indexIssues, issueCounts, type IssueWhere, type PlanOrg } from "@/lib/campaign-plan-checks";
import { typeSpec } from "@/lib/campaign-plan-specs";
import { planCsvRows, planFileName, planPrintTitle, savedNote } from "@/lib/campaign-plan-text";
import { anchorOf, changeCount, clientPlan, diffPlans, isOpen, needsTeam, threadsOf } from "@/lib/campaign-plan-review";
import { launchItems, remindersDue } from "@/lib/campaign-plan-launch";
import { pickRefs } from "@/lib/campaign-plan-images";
import { refreshPlanAttention } from "@/lib/use-plan-attention";
import type { PlanEvent, PlanRecord } from "@/lib/campaign-plan-store";

type Editing =
  | { kind: "details" }
  | { kind: "campaign"; id: string | null }
  | { kind: "group"; campaignId: string; id: string | null }
  | { kind: "copy" }
  | { kind: "send" };

export type Tab = "plan" | "flow" | "checks" | "review" | "launch" | "results";

export const isTab = (v: unknown): v is Tab => v === "plan" || v === "flow" || v === "checks" || v === "review" || v === "launch" || v === "results";

type Load = { status: "loading" } | { status: "ready" } | { status: "missing" } | { status: "error"; error: string; setup: boolean };

// Save draft, from the header ("top") or the end of the plan ("bottom"): what
// it says shows beside the button that was used.
type SaveCheck = { from: "top" | "bottom" } & ({ state: "saving" } | { state: "saved"; at: string } | { state: "error"; error: string });

const isRecord = (v: unknown): v is PlanRecord => typeof v === "object" && v !== null && "plan" in v && "status" in v;

// Shows the first of these parts of the plan that's on the page, with a
// short highlight.
function revealFirst(ids: string[]) {
  const el = [...ids, "plan-top"].map((x) => document.getElementById(x)).find((x): x is HTMLElement => x !== null);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("ring-2", "ring-green-400", "ring-offset-2");
  window.setTimeout(() => el.classList.remove("ring-2", "ring-green-400", "ring-offset-2"), 1600);
}

// The line, ad, group or campaign, whichever is on the page.
function reveal(where: IssueWhere) {
  revealFirst(
    [
      where.lineId && `pl-${where.lineId}`,
      where.adId && `pa-${where.adId}`,
      where.groupId && `pg-${where.groupId}`,
      where.campaignId && `pc-${where.campaignId}`,
    ].filter((x): x is string => Boolean(x))
  );
}

export function PlanPage({ id, initialTab = "plan" }: { id: string; initialTab?: Tab }) {
  const me = useMe();
  const canEdit = hasRole(me, "analyst");
  const to = useClientPath();
  const router = useRouter();
  const [today] = useState(localToday);
  const [rec, setRec] = useState<PlanRecord | null>(null);
  const [events, setEvents] = useState<PlanEvent[]>([]);
  const [clientName, setClientName] = useState("");
  const [org, setOrg] = useState<PlanOrg | null>(null);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [reloads, setReloads] = useState(0);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saveCheck, setSaveCheck] = useState<SaveCheck | null>(null);
  const [claudeWriting, setClaudeWriting] = useState(false);
  const claude = useClaudeStatus(canEdit);
  const claudeOn = canEdit && claude.status?.configured === true;
  // Claude's answers and the page's own edits can arrive out of order: the
  // page keeps the newest version of the plan.
  const takePlan = useCallback((next: PlanRecord) => setRec((cur) => newerRecord(cur, next)), []);
  const editorClaude = claudeOn ? { planId: id, onUsage: claude.setUsage } : null;

  useEffect(() => {
    let alive = true;
    fetch(api(`/api/campaign-plans?id=${encodeURIComponent(id)}`))
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!alive) return;
        if (r.status === 404) return setLoad({ status: "missing" });
        if (!r.ok || !isRecord(d.plan)) {
          return setLoad({ status: "error", error: typeof d.error === "string" ? d.error : "Couldn't load the plan. Try again.", setup: d.code === "setup" });
        }
        takePlan(d.plan);
        setEvents(Array.isArray(d.events) ? (d.events as PlanEvent[]) : []);
        setClientName(typeof (d.client as { name?: unknown } | undefined)?.name === "string" ? (d.client as { name: string }).name : "");
        // The client's sector (Onboarding page), for the sector warnings.
        const o = (d.client as { org?: { sector?: unknown; nonprofit?: unknown } } | undefined)?.org;
        setOrg(o ? { sector: typeof o.sector === "string" ? o.sector : null, nonprofit: o.nonprofit === true } : null);
        setLoad({ status: "ready" });
      })
      .catch(() => alive && setLoad({ status: "error", error: "Couldn't reach the app. Try again.", setup: false }));
    return () => {
      alive = false;
    };
  }, [id, reloads, takePlan]);

  const all = useMemo(() => (rec ? checkPlan(rec.plan, org) : []), [rec, org]);
  // Where the images Claude picked show from (read again as the picks change).
  const refs = useMemo(() => (rec ? pickRefs(rec.plan) : []), [rec]);
  const pickViews = usePlanPickViews(id, refs);
  const issues = useMemo(() => indexIssues(all), [all]);
  const counts = issueCounts(all);
  usePrintTitle(rec ? planPrintTitle(clientName, rec.plan.title) : null);

  // The client review: its link, versions and comments, and the latest
  // version sent as the client saw it (for what was edited since).
  const review = usePlanReview(id, load.status === "ready");
  const versionPlans = useVersionPlans(id);
  const { load: loadVersion } = versionPlans;
  const sentVersion = rec?.sentVersion ?? null;
  useEffect(() => {
    if (sentVersion !== null) loadVersion(sentVersion);
  }, [sentVersion, loadVersion]);
  const sentPlan = sentVersion !== null ? (versionPlans.plans[sentVersion] ?? null) : null;
  const threads = useMemo(() => threadsOf(review.data?.comments ?? []), [review.data]);
  const waiting = threads.filter(needsTeam).length;
  const [focus, setFocus] = useState<{ threadId: string; at: number } | null>(null);
  // A part's comment count opens its first open comment in the Review tab.
  const openThread = useCallback(
    (target: string) => {
      const t = threads.find((x) => x.root.target === target && isOpen(x));
      if (!t) return;
      setTab("review");
      setFocus({ threadId: t.root.id, at: Date.now() });
    },
    [threads]
  );
  const notes = useMemo(() => teamNotes(threads, openThread), [threads, openThread]);

  // What Save draft says while the plan is as it checked it (the next edit
  // saves too, and takes the note away), with the changes the client hasn't
  // been sent yet.
  const savedText = useMemo(() => {
    if (!rec || saveCheck?.state !== "saved" || saveCheck.at !== rec.updatedAt) return null;
    const edits = sentPlan ? changeCount(diffPlans(sentPlan, clientPlan(rec.plan))) : null;
    const final = rec.approvedVersion !== null && (rec.status === "approved" || rec.status === "live");
    return savedNote({ status: rec.status, lastChange: formatWhen(rec.updatedAt), sentVersion: rec.sentVersion, edits, final, claudeWriting });
  }, [rec, saveCheck, sentPlan, claudeWriting]);
  const saveState: SaveState = saveCheck?.state === "saving" ? "saving" : savedText ? "saved" : "idle";

  // The launch steps as saved (ticks, notes, the team's own) and the reminders
  // due, counted on the tab while the plan is approved or live.
  const launch = useLaunch(id, load.status === "ready");
  const items = useMemo(() => (rec ? launchItems(rec.plan, launch.records ?? []) : []), [rec, launch.records]);
  const due = rec && launch.records ? remindersDue(items, rec.status, today) : 0;

  // The results, kept while the plan stays as it was read (a change reads them again).
  const [results, setResults] = useState<{ key: string; load: ResultsLoad } | null>(null);
  const resultsKey = rec ? `${rec.id}:${rec.updatedAt}` : "";
  const resultsLoad = results?.key === resultsKey ? results.load : null;
  const setResultsLoad = useCallback((l: ResultsLoad | null) => setResults(l ? { key: resultsKey, load: l } : null), [resultsKey]);

  // One edit, sent with the plan's id; the page shows the plan the server
  // answers with (the latest, also when the edit was refused).
  const apply = useCallback(
    async (op: PlanOp): Promise<SaveOutcome> => {
      setBusy(true);
      const r = await sendJson("PATCH", "/api/campaign-plans", { id, op });
      setBusy(false);
      if (r.ok && isRecord(r.data.plan)) {
        takePlan(r.data.plan);
        return { ok: true };
      }
      if (r.ok) return { ok: false, error: "Something went wrong. Try again." };
      const latest = isRecord(r.data.plan) ? r.data.plan : null;
      if (latest) takePlan(latest);
      if (r.status === 404) setLoad({ status: "missing" });
      return { ok: false, error: r.error, code: typeof r.data.code === "string" ? r.data.code : undefined, latest: latest?.plan };
    },
    [id, takePlan]
  );

  // Moves, copies and deletes from the plan itself.
  async function quick(op: PlanOp) {
    setNotice(null);
    const r = await apply(op);
    if (!r.ok) setNotice(r.code === "gone" ? `${r.error} The plan now shows the latest version.` : r.error);
  }

  function goTo(where: IssueWhere) {
    setTab("plan");
    window.setTimeout(() => reveal(where), 60);
  }

  // A comment's part or line, from the Review tab.
  function showTarget(target: string) {
    setTab("plan");
    window.setTimeout(() => revealFirst([anchorOf(target)]), 60);
  }

  async function changeStatus(next: PlanStatus) {
    if (!rec || next === rec.status) return;
    if ((next === "with_client" || next === "live") && counts.errors > 0) {
      const errors = `${counts.errors} ${counts.errors === 1 ? "error" : "errors"}`;
      if (!window.confirm(`The checks found ${errors} in this plan. Mark it ${STATUS_LABELS[next]} anyway?`)) return;
    }
    setBusy(true);
    setNotice(null);
    const r = await sendJson("PATCH", "/api/campaign-plans", { id, status: next, expectedStatus: rec.status });
    setBusy(false);
    if (!r.ok) {
      if (isRecord(r.data.plan)) takePlan(r.data.plan);
      if (r.status === 404) setLoad({ status: "missing" });
      return setNotice(r.error);
    }
    if (isRecord(r.data.plan)) takePlan(r.data.plan);
    // The history gains the step.
    setReloads((n) => n + 1);
    refreshPlanAttention();
  }

  async function removePlan() {
    if (!rec || !window.confirm(`Delete "${rec.plan.title}"? This can't be undone.`)) return;
    setBusy(true);
    const r = await sendJson("DELETE", "/api/campaign-plans", { id });
    if (!r.ok && r.status !== 404) {
      setBusy(false);
      return setNotice(r.error);
    }
    router.push(to("/campaign-plans"));
  }

  function exportCsv() {
    if (rec) downloadCsv(planFileName(rec.plan.title, "csv"), planCsvRows(rec.plan));
  }

  // Every edit saves as it's made (an editor's own Save, Claude's parts as
  // they finish), so Save draft reads the plan back from the app to check
  // and says when it last changed. The buttons wait while an edit is saving.
  async function saveDraft(from: "top" | "bottom") {
    if (!rec) return;
    setNotice(null);
    setSaveCheck({ from, state: "saving" });
    try {
      const r = await fetch(api(`/api/campaign-plans?id=${encodeURIComponent(id)}`), { cache: "no-store" });
      const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (r.status === 404) {
        setSaveCheck(null);
        return setLoad({ status: "missing" });
      }
      if (!r.ok || !isRecord(d.plan)) {
        return setSaveCheck({ from, state: "error", error: typeof d.error === "string" ? d.error : "Couldn't check that the plan saved. Try again." });
      }
      takePlan(d.plan);
      if (Array.isArray(d.events)) setEvents(d.events as PlanEvent[]);
      setSaveCheck({ from, state: "saved", at: newerRecord(rec, d.plan).updatedAt });
    } catch {
      setSaveCheck({ from, state: "error", error: "Couldn't reach the app to check that the plan saved. Try again in a moment." });
    }
  }

  const plan = rec?.plan ?? null;
  const actions: PlanActions = {
    canEdit,
    busy,
    editDetails: () => setEditing({ kind: "details" }),
    addCampaign: () => setEditing({ kind: "campaign", id: null }),
    editCampaign: (cid) => setEditing({ kind: "campaign", id: cid }),
    moveCampaign: (cid, dir) => {
      const i = plan?.campaigns.findIndex((c) => c.id === cid) ?? -1;
      if (i >= 0) void quick({ op: "campaign.move", id: cid, index: Math.max(0, i + dir) });
    },
    duplicateCampaign: (cid) => {
      const i = plan?.campaigns.findIndex((c) => c.id === cid) ?? -1;
      if (plan && i >= 0) void quick({ op: "campaign.add", value: duplicateCampaign(plan.campaigns[i]), index: i + 1 });
    },
    removeCampaign: (cid) => {
      const c = plan?.campaigns.find((x) => x.id === cid);
      if (!c) return;
      const kind = typeSpec(c.platform, c.type).groupLabel.toLowerCase();
      const groups = c.groups.length > 0 ? ` and its ${c.groups.length === 1 ? kind : `${c.groups.length} ${kind}s`}` : "";
      if (window.confirm(`Delete ${c.name ? `"${c.name}"` : "this campaign"}${groups}? This can't be undone.`)) void quick({ op: "campaign.remove", id: cid });
    },
    addGroup: (cid) => setEditing({ kind: "group", campaignId: cid, id: null }),
    editGroup: (cid, gid) => setEditing({ kind: "group", campaignId: cid, id: gid }),
    moveGroup: (cid, gid, dir) => {
      const i = plan?.campaigns.find((c) => c.id === cid)?.groups.findIndex((g) => g.id === gid) ?? -1;
      if (i >= 0) void quick({ op: "group.move", campaignId: cid, id: gid, index: Math.max(0, i + dir) });
    },
    duplicateGroup: (cid, gid) => {
      const groups = plan?.campaigns.find((c) => c.id === cid)?.groups ?? [];
      const i = groups.findIndex((g) => g.id === gid);
      if (i >= 0) void quick({ op: "group.add", campaignId: cid, value: duplicateGroup(groups[i]), index: i + 1 });
    },
    removeGroup: (cid, gid) => {
      const g = plan?.campaigns.find((c) => c.id === cid)?.groups.find((x) => x.id === gid);
      if (g && window.confirm(`Delete ${g.name ? `"${g.name}"` : "this group"} and its ads? This can't be undone.`)) {
        void quick({ op: "group.remove", campaignId: cid, id: gid });
      }
    },
  };

  const closeEditor = () => setEditing(null);
  const sheetOpen = editing !== null;

  return (
    <PickViewsProvider value={pickViews}>
      <div className="print:hidden" inert={sheetOpen}>
        <Header
          title="Campaign Plans"
          subtitle="Plan each campaign's settings, keywords and ads, check them against each platform's rules, and get them approved"
          actions={
            rec ? (
              <>
                {canEdit ? (
                  <label className="flex items-center gap-2 text-sm text-zinc-600">
                    Status
                    <select
                      value={rec.status}
                      disabled={busy}
                      onChange={(e) => isPlanStatus(e.target.value) && void changeStatus(e.target.value)}
                      className={`${selectClass} py-2`}
                    >
                      {PLAN_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <PlanStatusBadge status={rec.status} />
                )}
                {canEdit && <SaveButton status={rec.status} state={saveState} disabled={busy} onClick={() => void saveDraft("top")} />}
                {canEdit && (
                  <button type="button" onClick={() => setEditing({ kind: "send" })} disabled={busy} className={primaryButton}>
                    <Send size={15} aria-hidden /> Send to client
                  </button>
                )}
                {canEdit && (
                  <button type="button" onClick={() => setEditing({ kind: "copy" })} disabled={busy} className={secondaryButton}>
                    <CopyPlus size={15} aria-hidden /> Make a copy
                  </button>
                )}
                <button type="button" onClick={() => window.print()} className={secondaryButton}>
                  <Printer size={15} aria-hidden /> Print
                </button>
                {rec.plan.campaigns.length > 0 && (
                  <button type="button" onClick={exportCsv} className={secondaryButton}>
                    Export
                  </button>
                )}
                {canEdit && (
                  <button type="button" onClick={removePlan} disabled={busy} className={`${iconButton} p-2 hover:text-rose-600`} aria-label="Delete this plan" title="Delete this plan">
                    <Trash2 size={16} aria-hidden />
                  </button>
                )}
              </>
            ) : null
          }
        />
      </div>
      <main className="flex-1 px-4 py-6 sm:px-6 print:p-0" inert={sheetOpen}>
        <div className="mx-auto max-w-5xl space-y-4">
          <Link href={to("/campaign-plans")} className="inline-flex items-center gap-1 text-sm font-medium text-zinc-600 hover:text-zinc-900 print:hidden">
            <ArrowLeft size={15} aria-hidden /> All plans
          </Link>
          {load.status === "loading" && (
            <div className="flex items-center gap-2 py-16 text-zinc-400">
              <Loader2 size={18} className="animate-spin" aria-hidden />
              <span className="text-sm">Loading…</span>
            </div>
          )}
          {load.status === "missing" && (
            <div className="rounded-xl border border-zinc-200 bg-white px-6 py-12 text-center shadow-sm">
              <h2 className="text-base font-semibold text-zinc-900">This plan isn&apos;t here</h2>
              <p className="mt-1 text-sm text-zinc-500">It was deleted, or it belongs to another client.</p>
              <Link href={to("/campaign-plans")} className={`${secondaryButton} mt-4`}>
                See all plans
              </Link>
            </div>
          )}
          {load.status === "error" && (
            <p className={`rounded-lg border px-4 py-3 text-sm ${load.setup ? "border-amber-200 bg-amber-50 text-amber-900" : "border-rose-200 bg-rose-50 text-rose-800"}`}>{load.error}</p>
          )}
          {rec && load.status === "ready" && (
            <>
              {notice && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 print:hidden" role="alert">
                  <span className="flex-1">{notice}</span>
                  <button type="button" onClick={() => setNotice(null)} className="text-xs font-medium underline">
                    Dismiss
                  </button>
                </div>
              )}
              {saveCheck?.from === "top" && <SaveNote check={saveCheck} text={savedText} onDismiss={() => setSaveCheck(null)} />}
              <ReviewStrip
                rec={rec}
                data={review.data}
                threads={threads}
                sentPlan={sentPlan}
                canEdit={canEdit}
                onSend={() => setEditing({ kind: "send" })}
                onOpenReview={() => setTab("review")}
              />
              {claudeOn && (
                <ClaudePanel
                  rec={rec}
                  usage={claude.status?.usage ?? null}
                  images={claude.status?.images ?? null}
                  isAdmin={hasRole(me, "admin")}
                  onImages={claude.setImages}
                  onPlan={takePlan}
                  onUsage={claude.setUsage}
                  apply={apply}
                  onWorking={setClaudeWriting}
                />
              )}
              <div className="flex gap-1 overflow-x-auto border-b border-zinc-200 print:hidden" role="tablist" aria-label="Plan views">
                {(
                  [
                    ["plan", "Plan"],
                    ["flow", "Flow"],
                    ["checks", "Checks"],
                    ["review", "Review"],
                    ["launch", "Launch"],
                    ["results", "Results"],
                  ] as const
                ).map(([t, label]) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    id={`plan-tab-${t}`}
                    aria-selected={tab === t}
                    aria-controls={`plan-panel-${t}`}
                    onClick={() => setTab(t)}
                    className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium ${
                      tab === t ? "border-green-600 text-zinc-900" : "border-transparent text-zinc-500 hover:text-zinc-800"
                    }`}
                  >
                    {label}
                    {t === "checks" && <ChecksBadge errors={counts.errors} warnings={counts.warnings} />}
                    {t === "review" && waiting > 0 && (
                      <span className="rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">
                        {waiting}
                        <span className="sr-only">{waiting === 1 ? " comment waits for an answer" : " comments wait for an answer"}</span>
                      </span>
                    )}
                    {t === "launch" && due > 0 && (
                      <span className="rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">
                        {due}
                        <span className="sr-only">{due === 1 ? " reminder due" : " reminders due"}</span>
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <div id="plan-panel-plan" role="tabpanel" aria-labelledby="plan-tab-plan" className={tab === "plan" ? undefined : "hidden print:block"}>
                <PlanDocument plan={rec.plan} status={rec.status} clientName={clientName} issues={issues} actions={actions} today={today} notes={notes} />
                <div className="mt-6">
                  <PlanHistory rec={rec} events={events} />
                </div>
                {canEdit && (
                  <section className="mt-6 rounded-xl border border-zinc-200 bg-white px-4 py-3 shadow-sm print:hidden" aria-label="Save or send the plan">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      {/* What its Save draft found takes the line's place. */}
                      {saveCheck?.from === "bottom" && saveCheck.state === "error" ? (
                        <p role="status" className="min-w-48 flex-1 text-sm text-rose-700">
                          {saveCheck.error}
                        </p>
                      ) : saveCheck?.from === "bottom" && savedText ? (
                        <p role="status" className="flex min-w-48 flex-1 items-start gap-1.5 text-sm text-green-800">
                          <Check size={15} className="mt-0.5 shrink-0 text-green-600" aria-hidden />
                          <span>{savedText}</span>
                        </p>
                      ) : (
                        <p role="status" className="min-w-48 flex-1 text-sm text-zinc-600">
                          {rec.sentVersion === null
                            ? "Every change saves as you make it, and nothing goes to the client until you send it."
                            : "Every change saves as you make it."}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <SaveButton status={rec.status} state={saveState} disabled={busy} onClick={() => void saveDraft("bottom")} />
                        <button type="button" onClick={() => setEditing({ kind: "send" })} disabled={busy} className={primaryButton}>
                          <Send size={15} aria-hidden /> Send to client
                        </button>
                      </div>
                    </div>
                  </section>
                )}
              </div>
              {tab === "flow" && (
                <div id="plan-panel-flow" role="tabpanel" aria-labelledby="plan-tab-flow" className="print:hidden">
                  <PlanFlow rec={rec} issues={issues} onGo={goTo} />
                </div>
              )}
              {tab === "checks" && (
                <div id="plan-panel-checks" role="tabpanel" aria-labelledby="plan-tab-checks" className="print:hidden">
                  <PlanChecks
                    plan={rec.plan}
                    issues={all}
                    canEdit={canEdit}
                    onGo={goTo}
                    onEditDetails={actions.editDetails}
                    onEditCampaign={actions.editCampaign}
                    onEditGroup={actions.editGroup}
                  />
                </div>
              )}
              {tab === "review" && (
                <div id="plan-panel-review" role="tabpanel" aria-labelledby="plan-tab-review" className="print:hidden">
                  <ReviewTab
                    rec={rec}
                    review={review}
                    threads={threads}
                    canEdit={canEdit}
                    versionPlans={versionPlans}
                    focus={focus}
                    onPlan={takePlan}
                    onSend={() => setEditing({ kind: "send" })}
                    onShow={showTarget}
                  />
                </div>
              )}
              {tab === "launch" && (
                <div id="plan-panel-launch" role="tabpanel" aria-labelledby="plan-tab-launch" className="print:hidden">
                  <PlanLaunch rec={rec} launch={launch} items={items} canEdit={canEdit} today={today} onShowCampaign={(cid) => goTo({ campaignId: cid })} />
                </div>
              )}
              {tab === "results" && (
                <div id="plan-panel-results" role="tabpanel" aria-labelledby="plan-tab-results" className="print:hidden">
                  <PlanResults rec={rec} load={resultsLoad} setLoad={setResultsLoad} />
                </div>
              )}
            </>
          )}
        </div>
      </main>

      {rec && editing?.kind === "details" && <DetailsSheet plan={rec.plan} claude={editorClaude} save={apply} onClose={closeEditor} />}
      {rec && editing?.kind === "campaign" && (
        <CampaignSheet
          plan={rec.plan}
          campaignId={editing.id}
          claude={editorClaude}
          save={apply}
          onClose={closeEditor}
          onSaved={(cid) => {
            closeEditor();
            goTo({ campaignId: cid });
          }}
        />
      )}
      {rec && editing?.kind === "group" && (
        <GroupSheet
          plan={rec.plan}
          campaignId={editing.campaignId}
          groupId={editing.id}
          claude={editorClaude}
          save={apply}
          onClose={closeEditor}
          onSaved={(gid) => {
            const campaignId = editing.campaignId;
            closeEditor();
            goTo({ campaignId, groupId: gid });
          }}
        />
      )}
      {rec && editing?.kind === "send" && (
        <SendSheet
          rec={rec}
          data={review.data}
          sentPlan={sentPlan}
          errors={counts.errors}
          onClose={closeEditor}
          onPlan={(next) => {
            // A send refused because the client decided (or the plan moved)
            // meanwhile: their note, comments and step show too.
            takePlan(next);
            review.reload();
            setReloads((n) => n + 1);
          }}
          onSent={({ plan: sent, link, version }) => {
            takePlan(sent);
            if (link) review.setLink(link);
            review.addVersion(version);
            // The history gains the step.
            setReloads((n) => n + 1);
          }}
        />
      )}
      {rec && editing?.kind === "copy" && (
        <NewPlanSheet plans={[rec]} copyOf={rec.id} onClose={closeEditor} onCreated={(nid) => router.push(to(`/campaign-plans/${nid}`))} />
      )}
    </PickViewsProvider>
  );
}

type SaveState = "idle" | "saving" | "saved";

// "Save draft" while the plan is a draft, "Save" once it's further along;
// "Saved" while the plan is as Save draft found it.
function SaveButton({ status, state, disabled, onClick }: { status: PlanStatus; state: SaveState; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled || state === "saving"} className={secondaryButton}>
      {state === "saving" ? (
        <Loader2 size={15} className="animate-spin" aria-hidden />
      ) : state === "saved" ? (
        <Check size={15} className="text-green-600" aria-hidden />
      ) : (
        <Save size={15} aria-hidden />
      )}
      {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : status === "draft" ? "Save draft" : "Save"}
    </button>
  );
}

function SaveNote({ check, text, onDismiss }: { check: SaveCheck; text: string | null; onDismiss: () => void }) {
  if (check.state === "error") {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 print:hidden" role="alert">
        <span className="flex-1">{check.error}</span>
        <button type="button" onClick={onDismiss} className="text-xs font-medium underline">
          Dismiss
        </button>
      </div>
    );
  }
  if (!text) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900 print:hidden" role="status">
      <Check size={16} className="mt-0.5 shrink-0 text-green-600" aria-hidden />
      <span className="flex-1">{text}</span>
      <button type="button" onClick={onDismiss} className="text-xs font-medium underline">
        Dismiss
      </button>
    </div>
  );
}

function ChecksBadge({ errors, warnings }: { errors: number; warnings: number }) {
  if (errors > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-50 px-1.5 text-xs text-rose-700">
        <CircleAlert size={12} aria-hidden />
        {errors}
        <span className="sr-only">{errors === 1 ? " error" : " errors"}</span>
      </span>
    );
  }
  if (warnings > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 text-xs text-amber-800">
        <TriangleAlert size={12} aria-hidden />
        {warnings}
        <span className="sr-only">{warnings === 1 ? " warning" : " warnings"}</span>
      </span>
    );
  }
  return <CircleCheck size={14} className="text-green-600" aria-label="No problems" />;
}
