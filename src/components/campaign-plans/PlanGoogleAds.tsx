"use client";

// Create in Google Ads on the Launch tab: the plan's new Google Search
// campaigns made in one of the client's linked Google Ads accounts, paused,
// after an admin confirms in a panel that lists what each will be (its
// settings, what it holds, what blocks it and what it leaves out). A budget,
// bidding or locations Create can't use is fixed in the panel and saved to the
// plan. Create has Google check every campaign first and makes none unless all
// pass. Once made, the card shows each campaign's status as Google has it,
// with Turn on (after a confirm that names its budget) and Pause. Before Turn
// on it warns when the account has no primary conversion action on. The panel's summary is worked out here from the plan; the route builds
// the request from the saved plan itself (lib/campaign-plan-google-ads.ts).
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { Check, CircleAlert, Loader2, Pause, Power, Rocket, TriangleAlert, Wrench } from "lucide-react";
import { Sheet, inputClass, primaryButton, secondaryButton, selectClass, sendJson } from "@/components/campaign-plans/ui";
import { api, useClientPath } from "@/lib/client-scope";
import { formatWhen } from "@/lib/dates";
import { dayText } from "@/lib/campaign-plan-text";
import { EDITOR_LANGUAGES } from "@/lib/campaign-plan-launch";
import {
  FIX_STRATEGIES,
  LANGUAGE_IDS,
  biddingFixText,
  campaignRequests,
  locationsFixText,
  bidsOnConversions,
  conversionWarning,
  type CampaignRequest,
  type LiveConversion,
  type Fix,
  type FixStrategy,
} from "@/lib/campaign-plan-google-ads";
import { COUNTRY_NAMES, readBidding, readTargeting } from "@/lib/campaign-plan-settings";
import { campaignSettings, type PlanCampaign } from "@/lib/campaign-plans";
import type { PlanRecord } from "@/lib/campaign-plan-store";

const card = "rounded-xl border border-zinc-200 bg-white p-5 shadow-sm";
const textButton = "text-xs font-medium text-green-700 hover:underline disabled:opacity-50";

type Account = { customerId: string; name: string | null; adGrants: boolean };
type Created = { planCampaignId: string; customerId: string; googleCampaignId: string; name: string; createdBy: string | null; createdAt: string };
type Result = { campaignId: string; name: string; status: "ok" | "blocked" | "error" | "made" | "skipped"; googleCampaignId?: string; errors: string[] };

type Status = { googleCampaignId: string; status: "ENABLED" | "PAUSED" | "REMOVED" | null; serving: string; budget: number | null; start: string | null };
type Conversions = { customerId: string; actions: LiveConversion[] };
type Load = { accounts: Account[]; created: Created[]; statuses: Status[]; conversions: Conversions[]; statusErrors: string[]; canCreate: boolean } | null;

const LANGUAGES = EDITOR_LANGUAGES.filter((l) => l.code in LANGUAGE_IDS);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const accountText = (a: { customerId: string; name: string | null }) =>
  `${a.name ? `${a.name} ` : ""}(${a.customerId.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3")})`;

export function GoogleAdsCreateCard({
  rec,
  today,
  onCreated,
  onPlan,
}: {
  rec: PlanRecord;
  today: string;
  onCreated: () => void;
  onPlan: (rec: PlanRecord) => void;
}) {
  const to = useClientPath();
  const [load, setLoad] = useState<Load>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const currency = rec.plan.currency || "USD";
  const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: 2 });
  const statusOf = (c: Created) => load?.statuses.find((x) => x.googleCampaignId === c.googleCampaignId);
  const nameOf = (c: Created) => load?.accounts.find((a) => a.customerId === c.customerId)?.name ?? null;
  const paused = useMemo(
    () => (load ? load.created.filter((c) => load.statuses.find((x) => x.googleCampaignId === c.googleCampaignId)?.status === "PAUSED") : []),
    [load],
  );
  // Per account with a paused campaign: what's tracked, and the warning when nothing primary is.
  const tracking = useMemo(() => {
    if (!load) return [];
    const ids = [...new Set(paused.map((c) => c.customerId))];
    return ids.flatMap((customerId) => {
      const actions = load.conversions.find((x) => x.customerId === customerId)?.actions;
      if (!actions) return [];
      const bids = paused.some((c) => {
        if (c.customerId !== customerId) return false;
        const pc = rec.plan.campaigns.find((p) => p.id === c.planCampaignId);
        return bidsOnConversions(pc ? readBidding(pc.bidding)?.strategy : null);
      });
      return [{ customerId, warning: conversionWarning(actions, bids), primaries: actions.filter((a) => a.primary).map((a) => a.name) }];
    });
  }, [load, paused, rec.plan]);
  const warningFor = (customerId: string) => tracking.find((t) => t.customerId === customerId)?.warning ?? null;

  // A start date still ahead: turned on before it, Google holds the campaign until then.
  const startsLater = (c: Created) => {
    const start = statusOf(c)?.start;
    return start && start > today ? start : null;
  };

  // Turns campaigns on (after a confirm that names what they can spend, and when) or pauses them.
  async function setOn(list: Created[], on: boolean, key: string) {
    if (on) {
      const lines = list.map((c) => {
        const b = statusOf(c)?.budget;
        const later = startsLater(c);
        return `${c.name}: ${b ? `up to ${money(b)} a day` : "its budget"}, ${later ? `starting ${dayText(later)}` : "starting now"}`;
      });
      const allLater = list.every((c) => startsLater(c));
      const when = allLater
        ? list.length === 1
          ? "Google holds it until its start date: nothing spends before then, and you can pause it any time."
          : "Google holds each one until its start date: nothing spends before then, and you can pause them any time."
        : "They can start spending right away.";
      const where = accountText({ customerId: list[0].customerId, name: nameOf(list[0]) });
      const warning = warningFor(list[0].customerId);
      const ask = `Turn on ${list.length === 1 ? "this campaign" : `these ${list.length} campaigns`} in ${where}? ${when}\n\n${lines.join("\n")}`;
      if (!window.confirm(warning ? `Warning: ${warning}\n\n${ask}` : ask)) return;
    }
    setSwitching(key);
    setError(null);
    const r = await sendJson("POST", "/api/campaign-plans/google-ads", { id: rec.id, action: "status", campaignIds: list.map((c) => c.planCampaignId), on });
    setSwitching(null);
    if (!r.ok) return setError(r.error);
    const failed = Array.isArray(r.data.results) ? (r.data.results as { name: string; ok: boolean; error?: string }[]).filter((x) => !x.ok) : [];
    if (failed.length) setError(failed.map((f) => `${f.name || "A campaign"}: ${f.error ?? "Google Ads didn't take the change."}`).join(" "));
    setLoad((l) =>
      l
        ? {
            ...l,
            statuses: Array.isArray(r.data.statuses) ? (r.data.statuses as Status[]) : l.statuses,
            conversions: Array.isArray(r.data.conversions) ? (r.data.conversions as Conversions[]) : l.conversions,
            statusErrors: Array.isArray(r.data.statusErrors) ? (r.data.statusErrors as string[]) : l.statusErrors,
          }
        : l,
    );
  }

  useEffect(() => {
    let alive = true;
    fetch(api(`/api/campaign-plans/google-ads?id=${encodeURIComponent(rec.id)}`))
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!alive) return;
        if (r.ok && Array.isArray(d.accounts) && Array.isArray(d.created)) {
          setError(null);
          return setLoad({
            accounts: d.accounts as Account[],
            created: d.created as Created[],
            statuses: Array.isArray(d.statuses) ? (d.statuses as Status[]) : [],
            conversions: Array.isArray(d.conversions) ? (d.conversions as Conversions[]) : [],
            statusErrors: Array.isArray(d.statusErrors) ? (d.statusErrors as string[]) : [],
            canCreate: d.canCreate === true,
          });
        }
        setError(typeof d.error === "string" ? d.error : "Couldn't load the Google Ads accounts. Try again.");
      })
      .catch(() => alive && setError("Couldn't reach the app. Try again."));
    return () => {
      alive = false;
    };
  }, [rec.id, reloads]);

  const done = useCallback(
    (created: Created[]) => {
      setLoad((l) => (l ? { ...l, created } : l));
      onCreated();
    },
    [onCreated],
  );

  async function forget(c: Created) {
    if (!window.confirm(`Let "${c.name}" be created again? Do this only if it was deleted in Google Ads, or you'll have it twice.`)) return;
    setForgetting(c.planCampaignId);
    const r = await sendJson("POST", "/api/campaign-plans/google-ads", { id: rec.id, action: "forget", campaignId: c.planCampaignId });
    setForgetting(null);
    if (!r.ok) return setError(r.error);
    if (Array.isArray(r.data.created)) setLoad((l) => (l ? { ...l, created: r.data.created as Created[] } : l));
  }

  return (
    <section className={card} aria-labelledby="launch-google-ads">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 id="launch-google-ads" className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
            <Rocket size={16} className="text-zinc-500" aria-hidden /> Create in Google Ads
          </h3>
          <p className="mt-1 text-sm text-zinc-600">
            Makes the plan&rsquo;s new Search campaigns in the client&rsquo;s Google Ads account, paused, with their settings, ad groups,
            keywords, ads and assets. Nothing runs or spends until someone turns them on, here or in Google Ads.
          </p>
        </div>
        {load?.canCreate && load.accounts.length > 0 && (
          <button type="button" onClick={() => setOpen(true)} className={primaryButton}>
            Create in Google Ads
          </button>
        )}
      </div>
      {error && (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {error}{" "}
          <button type="button" className={textButton} onClick={() => setReloads((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
      {!load && !error && <p className="mt-3 text-xs text-zinc-500">Loading the Google Ads accounts&hellip;</p>}
      {load && load.accounts.length === 0 && (
        <p className="mt-3 text-sm text-zinc-600">
          No Google Ads account is linked to this client yet.{" "}
          <Link href={to("/integrations/google-ads")} className={textButton}>
            Link one on Integrations
          </Link>
        </p>
      )}
      {load && !load.canCreate && load.accounts.length > 0 && <p className="mt-3 text-xs text-zinc-500">Only an admin can create campaigns in Google Ads.</p>}
      {load && load.created.length > 0 && (
        <div className="mt-3 border-t border-zinc-100 pt-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-zinc-600">Created in Google Ads</p>
            <div className="flex flex-wrap items-center gap-3">
              <a href="https://ads.google.com/aw/campaigns" target="_blank" rel="noopener noreferrer" className={textButton}>
                Open Google Ads
              </a>
              {load.canCreate && paused.length > 1 && new Set(paused.map((c) => c.customerId)).size === 1 && (
                <button type="button" className={secondaryButton} disabled={switching !== null} onClick={() => void setOn(paused, true, "all")}>
                  {switching === "all" ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Power size={15} aria-hidden />} Turn on all{" "}
                  {paused.length}
                </button>
              )}
            </div>
          </div>
          {tracking.map((t) =>
            t.warning ? (
              <p key={t.customerId} className="mb-2 flex items-start gap-1.5 rounded-md bg-amber-50 p-2 text-xs text-amber-900" role="note">
                <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
                <span>
                  {tracking.length > 1 ? `${accountText({ customerId: t.customerId, name: load.accounts.find((a) => a.customerId === t.customerId)?.name ?? null })}: ` : ""}
                  {t.warning}{" "}
                  <a href="https://ads.google.com/aw/conversions" target="_blank" rel="noopener noreferrer" className="font-medium underline">
                    Open Conversions in Google Ads
                  </a>
                </span>
              </p>
            ) : (
              <p key={t.customerId} className="mb-2 flex items-start gap-1.5 text-xs text-zinc-600">
                <Check size={14} className="mt-0.5 shrink-0 text-green-600" aria-hidden />
                <span>{`Counts conversions with ${t.primaries.map((n) => `"${n}"`).join(", ")} (primary in Google Ads).`}</span>
              </p>
            ),
          )}
          <ul className="space-y-2">
            {load.created.map((c) => {
              const live = statusOf(c);
              const gone = live && (live.status === "REMOVED" || live.status === null);
              const tone = !live ? "text-zinc-500" : live.status === "ENABLED" ? "text-green-700" : gone ? "text-red-700" : "text-zinc-600";
              return (
                <li key={c.planCampaignId} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-700">
                  {live?.status === "ENABLED" ? (
                    <Power size={14} className="text-green-600" aria-hidden />
                  ) : (
                    <Check size={14} className="text-zinc-400" aria-hidden />
                  )}
                  <span className="font-medium text-zinc-900">{c.name}</span>
                  <span className={`text-xs font-medium ${tone}`}>
                    {!live
                      ? "Status not read"
                      : live.status === "ENABLED" && startsLater(c)
                        ? `Turned on: starts ${dayText(startsLater(c) ?? "")}`
                        : live.status === "PAUSED" && startsLater(c)
                          ? `Paused · starts ${dayText(startsLater(c) ?? "")} once turned on`
                          : live.serving}
                    {live?.budget ? ` · ${money(live.budget)} a day` : ""}
                  </span>
                  <span className="text-xs text-zinc-500">
                    in {accountText({ customerId: c.customerId, name: nameOf(c) })}, campaign ID {c.googleCampaignId}, created {formatWhen(c.createdAt)}
                    {c.createdBy ? ` by ${c.createdBy}` : ""}
                  </span>
                  {load.canCreate && live?.status === "PAUSED" && (
                    <button type="button" className={secondaryButton} disabled={switching !== null} onClick={() => void setOn([c], true, c.planCampaignId)}>
                      {switching === c.planCampaignId ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Power size={15} aria-hidden />}{" "}
                      {startsLater(c) ? `Turn on (starts ${dayText(startsLater(c) ?? "")})` : "Turn on"}
                    </button>
                  )}
                  {load.canCreate && live?.status === "ENABLED" && (
                    <button type="button" className={secondaryButton} disabled={switching !== null} onClick={() => void setOn([c], false, c.planCampaignId)}>
                      {switching === c.planCampaignId ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Pause size={15} aria-hidden />} Pause
                    </button>
                  )}
                  {load.canCreate && (!live || gone) && (
                    <button type="button" className={textButton} disabled={forgetting !== null} onClick={() => forget(c)}>
                      {forgetting === c.planCampaignId ? "Forgetting…" : "Deleted in Google Ads? Forget it"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {load.statusErrors.length > 0 && <p className="mt-2 text-xs text-amber-800">Couldn&rsquo;t read the status from Google: {load.statusErrors[0]}</p>}
        </div>
      )}
      {open && load && <CreatePanel rec={rec} today={today} accounts={load.accounts} created={load.created} onClose={() => setOpen(false)} onDone={done} onPlan={onPlan} />}
    </section>
  );
}

function CreatePanel({
  rec,
  today,
  accounts,
  created,
  onClose,
  onDone,
  onPlan,
}: {
  rec: PlanRecord;
  today: string;
  accounts: Account[];
  created: Created[];
  onClose: () => void;
  onDone: (created: Created[]) => void;
  onPlan: (rec: PlanRecord) => void;
}) {
  const titleId = useId();
  const accountId = useId();
  const languageId = useId();
  const [customerId, setCustomerId] = useState(accounts[0]?.customerId ?? "");
  const [language, setLanguage] = useState("en");
  const [political, setPolitical] = useState(false);
  const [busy, setBusy] = useState<"check" | "create" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What Google said, for the account, language and plan version it was about.
  const [results, setResults] = useState<{ action: "check" | "create"; key: string; passed: boolean; list: Result[] } | null>(null);
  const key = `${customerId}|${language}|${rec.updatedAt}`;
  const currency = rec.plan.currency || "USD";

  const requests = useMemo(
    () => campaignRequests(rec.plan, { customerId: customerId || "0000000000", language, today, validateOnly: true }),
    [rec.plan, customerId, language, today],
  );
  const isMade = (r: CampaignRequest) => created.some((c) => c.planCampaignId === r.campaignId);
  const toMake = requests.filter((r) => !isMade(r));
  const blocked = toMake.filter((r) => r.blockers.length > 0);
  const account = accounts.find((a) => a.customerId === customerId);
  const ready = !political && toMake.length > 0 && blocked.length === 0 && Boolean(account);
  const current = results?.key === key ? results : null;

  async function send(action: "check" | "create") {
    setBusy(action);
    setError(null);
    const r = await sendJson("POST", "/api/campaign-plans/google-ads", { id: rec.id, action, customerId, language, euPolitical: political });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    const list = Array.isArray(r.data.results) ? (r.data.results as Result[]) : [];
    setResults({ action, key, passed: r.data.passed === true, list });
    if (action === "create" && r.data.passed === true && Array.isArray(r.data.created)) onDone(r.data.created as Created[]);
  }

  const resultFor = (r: CampaignRequest) => current?.list.find((x) => x.campaignId === r.campaignId);
  const made = current?.action === "create" && current.passed ? current.list.filter((r) => r.status === "ok").length : 0;
  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className={textButton} disabled={!ready || busy !== null} onClick={() => send("check")}>
        {busy === "check" ? "Checking with Google…" : "Only check with Google"}
      </button>
      <button type="button" className={primaryButton} disabled={!ready || busy !== null || made > 0} onClick={() => send("create")}>
        {busy === "create" ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
        {busy === "create" ? "Checking, then creating…" : toMake.length === 1 ? "Create paused campaign" : `Create ${toMake.length} paused campaigns`}
      </button>
    </div>
  );

  return (
    <Sheet titleId={titleId} title="Create in Google Ads" subtitle={rec.title} onClose={onClose} busy={busy !== null} footer={footer}>
      <div className="space-y-4 px-5 py-4 text-sm text-zinc-700">
        {rec.status !== "approved" && rec.status !== "live" && (
          <p className="flex items-start gap-1.5 rounded-md bg-amber-50 p-2 text-amber-900">
            <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
            This plan isn&rsquo;t approved yet. You can still create its campaigns: they&rsquo;re paused until someone turns them on.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={accountId} className="mb-1 block text-xs font-medium text-zinc-600">
              Google Ads account
            </label>
            <select id={accountId} value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={`${selectClass} w-full`}>
              {accounts.map((a) => (
                <option key={a.customerId} value={a.customerId}>
                  {accountText(a)}
                  {a.adGrants ? " (Ad Grants)" : ""}
                </option>
              ))}
            </select>
            {account?.adGrants && (
              <p className="mt-1 text-xs text-amber-800">This is an Ad Grants account: Google caps its bids, so check the plan&rsquo;s bidding fits.</p>
            )}
          </div>
          <div>
            <label htmlFor={languageId} className="mb-1 block text-xs font-medium text-zinc-600">
              Language
            </label>
            <select id={languageId} value={language} onChange={(e) => setLanguage(e.target.value)} className={`${selectClass} w-full`}>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <fieldset>
          <legend className="mb-1 text-xs font-medium text-zinc-600">Do these campaigns contain EU political ads?</legend>
          <label className="mr-4 inline-flex items-center gap-1.5">
            <input type="radio" name={`${titleId}-eu`} checked={!political} onChange={() => setPolitical(false)} /> No
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="radio" name={`${titleId}-eu`} checked={political} onChange={() => setPolitical(true)} /> Yes
          </label>
          {political && (
            <p className="mt-1 text-xs text-red-700">VizionIQ doesn&rsquo;t create campaigns with EU political ads. Create them in Google Ads, where Google asks for what it needs.</p>
          )}
        </fieldset>
        <p className="rounded-md bg-zinc-50 p-2 text-xs text-zinc-600">
          Google checks every campaign first, and nothing is made unless it finds nothing wrong. Each campaign is made paused, on Google Search
          only (no Search partners, no Display), shown to people in its countries. Nothing runs or spends until someone turns it on, from
          this card or in Google Ads. Existing campaigns aren&rsquo;t changed.
        </p>
        {blocked.length > 0 && (
          <p className="text-xs text-zinc-600">
            {blocked.length === 1 ? "One campaign needs" : `${blocked.length} campaigns need`} a change before Create can make
            {blocked.length === 1 ? " it" : " them"}: fix it below, and it saves to the plan.
          </p>
        )}
        <ul className="space-y-3">
          {requests.map((r) => (
            <CampaignSummary
              key={r.campaignId}
              r={r}
              rec={rec}
              campaign={rec.plan.campaigns.find((c) => c.id === r.campaignId)}
              made={isMade(r)}
              result={resultFor(r)}
              currency={currency}
              onPlan={onPlan}
            />
          ))}
        </ul>
        {error && (
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        {current && !current.passed && (
          <p className="text-sm text-red-700" role="status">
            {current.action === "create"
              ? "Google found problems, so nothing was created. Fix what's listed in red, then create again."
              : "Google found problems. Fix what's listed in red, then create."}
          </p>
        )}
        {current?.action === "check" && current.passed && (
          <p className="text-sm text-green-700" role="status">
            Google checked them: nothing wrong. Create when you&rsquo;re ready.
          </p>
        )}
        {made > 0 && (
          <p className="text-sm text-green-700" role="status">
            {`${plural(made, "campaign")} created, paused. Turn ${made === 1 ? "it" : "them"} on from this card, once you've checked conversion tracking in Google Ads.`}
          </p>
        )}
      </div>
    </Sheet>
  );
}

function CampaignSummary({
  r,
  rec,
  campaign,
  made,
  result,
  currency,
  onPlan,
}: {
  r: CampaignRequest;
  rec: PlanRecord;
  campaign?: PlanCampaign;
  made: boolean;
  result?: Result;
  currency: string;
  onPlan: (rec: PlanRecord) => void;
}) {
  const c = r.counts;
  const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: 2 });
  const settings = [
    r.budget !== null ? `${money(r.budget)} a day` : "",
    r.start || r.end ? `${r.start ? dayText(r.start) : "when turned on"} to ${r.end ? dayText(r.end) : "no end date"}` : "",
    r.bidding ?? "",
    c.locations.length ? `people in ${c.locations.join(", ")}` : "",
  ].filter(Boolean);
  const holds = [
    plural(c.groups, "ad group"),
    plural(c.keywords, "keyword"),
    plural(c.negatives, "negative keyword"),
    plural(c.ads, "ad"),
    c.pins ? plural(c.pins, "pin") : "",
    c.sitelinks ? plural(c.sitelinks, "sitelink") : "",
    c.callouts ? plural(c.callouts, "callout") : "",
    c.snippets ? plural(c.snippets, "structured snippet") : "",
  ].filter(Boolean);
  const status =
    made || result?.status === "made"
      ? { text: "Already created", tone: "text-green-700" }
      : result?.status === "ok"
        ? { text: result.googleCampaignId ? `Created, paused (campaign ID ${result.googleCampaignId})` : "Checked: nothing wrong", tone: "text-green-700" }
        : null;
  // Blockers the form below fixes aren't listed twice.
  const fixable = !made && campaign && r.fixes.length > 0;
  const shown = fixable ? r.blockers.filter((b) => !r.fixes.some((f) => FIXED_BY_FORM[f].test(b))) : r.blockers;
  return (
    <li className="rounded-lg border border-zinc-200 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-zinc-900">{r.name}</span>
        {status && <span className={`text-xs font-medium ${status.tone}`}>{status.text}</span>}
      </div>
      {settings.length > 0 && <p className="mt-1 text-xs text-zinc-600">{settings.join(" · ")}</p>}
      {!made && r.blockers.length === 0 && <p className="mt-1 text-xs text-zinc-500">{holds.join(" · ")}</p>}
      {!made &&
        shown.map((b) => (
          <p key={b} className="mt-1 flex items-start gap-1.5 text-xs text-red-700">
            <CircleAlert size={13} className="mt-0.5 shrink-0" aria-hidden /> {b}
          </p>
        ))}
      {fixable && <FixForm key={rec.updatedAt} r={r} rec={rec} campaign={campaign} currency={currency} onPlan={onPlan} />}
      {!made &&
        r.notes.map((n) => (
          <p key={n} className="mt-1 flex items-start gap-1.5 text-xs text-amber-800">
            <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden /> {n}
          </p>
        ))}
      {result && (result.status === "error" || result.status === "skipped") && (
        <ul className="mt-2 space-y-1 rounded-md bg-red-50 p-2">
          {result.errors.map((e) => (
            <li key={e} className="text-xs text-red-800 wrap-anywhere">
              {e}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

// The blockers FixForm covers, by what it fixes.
const FIXED_BY_FORM: Record<Fix, RegExp> = { budget: /budget/i, bidding: /\bbid/i, locations: /locations/i };

// Fixes a campaign's budget, bidding or locations on the spot: the choice is
// written into the plan as text the plan reads back, and saved like any edit
// (it fails when someone changed the campaign since).
function FixForm({
  r,
  rec,
  campaign,
  currency,
  onPlan,
}: {
  r: CampaignRequest;
  rec: PlanRecord;
  campaign: PlanCampaign;
  currency: string;
  onPlan: (rec: PlanRecord) => void;
}) {
  const id = useId();
  const needs = new Set(r.fixes);
  const read = readBidding(campaign.bidding);
  const known = read && (FIX_STRATEGIES as readonly string[]).includes(read.strategy) ? (read.strategy as FixStrategy) : "Maximize clicks";
  const [budget, setBudget] = useState(campaign.budget && campaign.budget > 0 && campaign.budgetPeriod === "daily" ? String(campaign.budget) : "");
  const [strategy, setStrategy] = useState<FixStrategy>(known);
  const [amount, setAmount] = useState(read?.strategy === known ? String((known === "Target CPA" ? read?.target : read?.maxCpc) ?? "") : "");
  const [countries, setCountries] = useState<string[]>(() => readTargeting(campaign.locations)?.countries.map((c) => c.name) ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const budgetValue = Number(budget);
  const amountValue = amount.trim() ? Number(amount) : null;
  const problems = [
    needs.has("budget") && !(budgetValue > 0) ? "Enter a budget a day above zero." : "",
    needs.has("bidding") && strategy === "Target CPA" && !(amountValue && amountValue > 0) ? "Enter the target CPA." : "",
    needs.has("bidding") && amountValue !== null && !(amountValue > 0) ? "Enter an amount above zero, or leave it empty." : "",
    needs.has("locations") && countries.length === 0 ? "Pick at least one country." : "",
  ].filter(Boolean);

  async function save() {
    setBusy(true);
    setError(null);
    const expected = campaignSettings(campaign);
    const value = {
      ...expected,
      ...(needs.has("budget") ? { budget: budgetValue, budgetPeriod: "daily" } : {}),
      ...(needs.has("bidding") ? { bidding: biddingFixText(strategy, amountValue, currency) } : {}),
      ...(needs.has("locations") ? { locations: locationsFixText(countries) } : {}),
    };
    const res = await sendJson("PATCH", "/api/campaign-plans", { id: rec.id, op: { op: "campaign.set", id: campaign.id, value, expected } });
    setBusy(false);
    const saved = res.data.plan as PlanRecord | undefined;
    if (saved && typeof saved === "object" && "plan" in saved) onPlan(saved);
    if (!res.ok) setError(res.data.code === "conflict" ? "Someone changed this campaign since you opened it. Check it and save again." : res.error);
  }

  const toggle = (name: string) => setCountries((cs) => (cs.includes(name) ? cs.filter((c) => c !== name) : [...cs, name]));
  return (
    <div className="mt-2 space-y-3 rounded-md border border-zinc-200 bg-zinc-50 p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800">
        <Wrench size={13} aria-hidden /> Fix it here
      </p>
      {needs.has("budget") && (
        <div>
          <label htmlFor={`${id}-budget`} className="mb-1 block text-xs font-medium text-zinc-600">
            Budget a day ({currency})
          </label>
          <input
            id={`${id}-budget`}
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            className={`${inputClass} w-40`}
          />
        </div>
      )}
      {needs.has("bidding") && (
        <div>
          <span className="mb-1 block text-xs font-medium text-zinc-600">Bidding</span>
          {campaign.bidding.trim() && <p className="mb-1 text-xs text-zinc-500">The plan says: {campaign.bidding.trim().split("\n")[0]}</p>}
          <div className="flex flex-wrap items-end gap-2">
            <select
              aria-label="Bid strategy"
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as FixStrategy)}
              className={selectClass}
            >
              {FIX_STRATEGIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {strategy !== "Maximize conversions" && (
              <label className="text-xs text-zinc-600">
                <span className="mb-1 block">{strategy === "Target CPA" ? `Target CPA (${currency})` : `Max CPC, optional (${currency})`}</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className={`${inputClass} w-32`}
                />
              </label>
            )}
          </div>
        </div>
      )}
      {needs.has("locations") && (
        <fieldset>
          <legend className="mb-1 text-xs font-medium text-zinc-600">Countries (people in them)</legend>
          {campaign.locations.trim() && (
            <p className="mb-1 text-xs text-zinc-500">
              The plan says: {campaign.locations.trim().split("\n")[0]}. For states, cities or a radius, set the locations in Google Ads after
              it&rsquo;s created.
            </p>
          )}
          <div className="grid max-h-40 grid-cols-2 gap-x-3 gap-y-1 overflow-y-auto rounded border border-zinc-200 bg-white p-2 sm:grid-cols-3">
            {COUNTRY_NAMES.map((name) => (
              <label key={name} className="inline-flex items-center gap-1.5 text-xs text-zinc-700">
                <input type="checkbox" checked={countries.includes(name)} onChange={() => toggle(name)} /> {name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {problems.length > 0 && <p className="text-xs text-zinc-600">{problems[0]}</p>}
      {error && (
        <p className="text-xs text-red-700" role="alert">
          {error}
        </p>
      )}
      <button type="button" className={secondaryButton} disabled={busy || problems.length > 0} onClick={() => void save()}>
        {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null} Save to plan
      </button>
    </div>
  );
}
