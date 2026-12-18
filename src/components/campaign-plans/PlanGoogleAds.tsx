"use client";

// Create in Google Ads on the Launch tab: the plan's new Google Search
// campaigns made in one of the client's linked Google Ads accounts, paused,
// after an admin confirms in a panel that lists what each will be (its
// settings, what it holds, what blocks it and what it leaves out). Check with
// Google first has Google check everything without making anything; Create is
// open once that check passed for the same account and language. The panel's
// summary is worked out here from the plan; the route builds the request from
// the saved plan itself (lib/campaign-plan-google-ads.ts).
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { Check, CircleAlert, Loader2, Rocket, TriangleAlert } from "lucide-react";
import { Sheet, primaryButton, secondaryButton, selectClass, sendJson } from "@/components/campaign-plans/ui";
import { api, useClientPath } from "@/lib/client-scope";
import { formatWhen } from "@/lib/dates";
import { dayText } from "@/lib/campaign-plan-text";
import { EDITOR_LANGUAGES } from "@/lib/campaign-plan-launch";
import { LANGUAGE_IDS, campaignRequests, type CampaignRequest } from "@/lib/campaign-plan-google-ads";
import type { PlanRecord } from "@/lib/campaign-plan-store";

const card = "rounded-xl border border-zinc-200 bg-white p-5 shadow-sm";
const textButton = "text-xs font-medium text-green-700 hover:underline disabled:opacity-50";

type Account = { customerId: string; name: string | null; adGrants: boolean };
type Created = { planCampaignId: string; customerId: string; googleCampaignId: string; name: string; createdBy: string | null; createdAt: string };
type Result = { campaignId: string; name: string; status: "ok" | "blocked" | "error" | "made" | "skipped"; googleCampaignId?: string; errors: string[] };

type Load = { accounts: Account[]; created: Created[]; canCreate: boolean } | null;

const LANGUAGES = EDITOR_LANGUAGES.filter((l) => l.code in LANGUAGE_IDS);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const accountText = (a: { customerId: string; name: string | null }) =>
  `${a.name ? `${a.name} ` : ""}(${a.customerId.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3")})`;

export function GoogleAdsCreateCard({ rec, today, onCreated }: { rec: PlanRecord; today: string; onCreated: () => void }) {
  const to = useClientPath();
  const [load, setLoad] = useState<Load>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [forgetting, setForgetting] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(api(`/api/campaign-plans/google-ads?id=${encodeURIComponent(rec.id)}`))
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!alive) return;
        if (r.ok && Array.isArray(d.accounts) && Array.isArray(d.created)) {
          setError(null);
          return setLoad({ accounts: d.accounts as Account[], created: d.created as Created[], canCreate: d.canCreate === true });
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
            keywords, ads and assets. Nothing runs or spends until someone turns them on in Google Ads.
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
        <ul className="mt-3 space-y-1.5 border-t border-zinc-100 pt-3">
          {load.created.map((c) => (
            <li key={c.planCampaignId} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-700">
              <Check size={14} className="text-green-600" aria-hidden />
              <span className="font-medium text-zinc-900">{c.name}</span>
              <span className="text-xs text-zinc-500">
                created paused in {accountText({ customerId: c.customerId, name: load.accounts.find((a) => a.customerId === c.customerId)?.name ?? null })},
                campaign ID {c.googleCampaignId}, {formatWhen(c.createdAt)}
                {c.createdBy ? ` by ${c.createdBy}` : ""}
              </span>
              {load.canCreate && (
                <button type="button" className={textButton} disabled={forgetting !== null} onClick={() => forget(c)}>
                  {forgetting === c.planCampaignId ? "Forgetting…" : "Deleted in Google Ads? Forget it"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && load && <CreatePanel rec={rec} today={today} accounts={load.accounts} created={load.created} onClose={() => setOpen(false)} onDone={done} />}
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
}: {
  rec: PlanRecord;
  today: string;
  accounts: Account[];
  created: Created[];
  onClose: () => void;
  onDone: (created: Created[]) => void;
}) {
  const titleId = useId();
  const accountId = useId();
  const languageId = useId();
  const [customerId, setCustomerId] = useState(accounts[0]?.customerId ?? "");
  const [language, setLanguage] = useState("en");
  const [political, setPolitical] = useState(false);
  const [busy, setBusy] = useState<"check" | "create" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<{ action: "check" | "create"; key: string; list: Result[] } | null>(null);
  const key = `${customerId}|${language}`;

  const requests = useMemo(
    () => campaignRequests(rec.plan, { customerId: customerId || "0000000000", language, today, validateOnly: true }),
    [rec.plan, customerId, language, today],
  );
  const isMade = (r: CampaignRequest) => created.some((c) => c.planCampaignId === r.campaignId);
  const toMake = requests.filter((r) => !isMade(r));
  const blocked = toMake.filter((r) => r.blockers.length > 0);
  const checked = results?.action === "check" && results.key === key && results.list.every((r) => r.status === "ok" || r.status === "made");
  const account = accounts.find((a) => a.customerId === customerId);
  const ready = !political && toMake.length > 0 && blocked.length === 0 && Boolean(account);

  async function send(action: "check" | "create") {
    setBusy(action);
    setError(null);
    const r = await sendJson("POST", "/api/campaign-plans/google-ads", { id: rec.id, action, customerId, language, euPolitical: political });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    const list = Array.isArray(r.data.results) ? (r.data.results as Result[]) : [];
    setResults({ action, key, list });
    if (action === "create" && Array.isArray(r.data.created)) onDone(r.data.created as Created[]);
  }

  const resultFor = (r: CampaignRequest) => (results?.key === key ? results.list.find((x) => x.campaignId === r.campaignId) : undefined);
  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <button type="button" className={secondaryButton} disabled={!ready || busy !== null} onClick={() => send("check")}>
        {busy === "check" ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null} Check with Google
      </button>
      <button type="button" className={primaryButton} disabled={!ready || !checked || busy !== null} onClick={() => send("create")}>
        {busy === "create" ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null} Create paused campaigns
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
          Each campaign is made paused, on Google Search only (no Search partners, no Display), shown to people in its countries. Each one is made
          whole or not at all. Nothing runs or spends until someone turns it on in Google Ads. Existing campaigns aren&rsquo;t changed.
        </p>
        <ul className="space-y-3">
          {requests.map((r) => (
            <CampaignSummary key={r.campaignId} r={r} made={isMade(r)} result={resultFor(r)} currency={rec.plan.currency || "USD"} />
          ))}
        </ul>
        {error && (
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        {results?.action === "check" && results.key === key && (
          <p className={`text-sm ${checked ? "text-green-700" : "text-red-700"}`} role="status">
            {checked ? "Google checked them: nothing wrong. Create when you're ready." : "Google found problems: fix them in the plan and check again."}
          </p>
        )}
        {results?.action === "create" && (
          <p className="text-sm text-zinc-700" role="status">
            {`${plural(results.list.filter((r) => r.status === "ok").length, "campaign")} created, paused. Turn them on in Google Ads when you're ready.`}
          </p>
        )}
      </div>
    </Sheet>
  );
}

function CampaignSummary({ r, made, result, currency }: { r: CampaignRequest; made: boolean; result?: Result; currency: string }) {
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
  return (
    <li className="rounded-lg border border-zinc-200 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-zinc-900">{r.name}</span>
        {status && <span className={`text-xs font-medium ${status.tone}`}>{status.text}</span>}
      </div>
      {settings.length > 0 && <p className="mt-1 text-xs text-zinc-600">{settings.join(" · ")}</p>}
      {!made && r.blockers.length === 0 && <p className="mt-1 text-xs text-zinc-500">{holds.join(" · ")}</p>}
      {!made &&
        r.blockers.map((b) => (
          <p key={b} className="mt-1 flex items-start gap-1.5 text-xs text-red-700">
            <CircleAlert size={13} className="mt-0.5 shrink-0" aria-hidden /> {b}
          </p>
        ))}
      {!made &&
        r.notes.map((n) => (
          <p key={n} className="mt-1 flex items-start gap-1.5 text-xs text-amber-800">
            <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden /> {n}
          </p>
        ))}
      {result && (result.status === "error" || result.status === "skipped" || result.status === "blocked") && (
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
