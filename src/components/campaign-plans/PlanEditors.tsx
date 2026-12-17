"use client";

// The plan's editors, each a side sheet that saves one section: the plan's
// details, a campaign's settings, or a group with its ads. A save carries the
// section as the sheet opened it: when someone else saved that section since,
// the sheet says so and offers their version, or to save this one over it.
// The checks run as people type.
import { useDeferredValue, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, CopyPlus, Loader2, Plus, Trash2, X } from "lucide-react";
import {
  CharCounter,
  IssueLine,
  Sheet,
  iconButton,
  inputClass,
  labelClass,
  primaryButton,
  secondaryButton,
  selectClass,
  smallButton,
  textareaClass,
} from "@/components/campaign-plans/ui";
import {
  ASSET_FIELDS,
  ASSET_KINDS,
  ASSET_LABELS,
  BIDDING_OPTIONS,
  CALLOUT_CHARS,
  CAMPAIGN_TYPES,
  PLATFORM_IDS,
  PLATFORMS,
  SEARCH_THEMES_MAX,
  SITELINK_CHARS,
  adFormatOf,
  typeSpec,
  type AdFormat,
  type AssetKind,
  type FieldSpec,
  type Platform,
} from "@/lib/campaign-plan-specs";
import {
  BRIEF_CHARS,
  BUDGET_PERIODS,
  BUDGET_PERIOD_LABELS,
  MAX_ADS,
  TITLE_CHARS,
  blankAd,
  blankCampaign,
  blankGroup,
  campaignSettings,
  cleanCampaignSettings,
  cleanDetails,
  cleanGroup,
  isBlankAd,
  keywordsFromText,
  linesFromText,
  newId,
  planDetails,
  splitLines,
  type CampaignSettings,
  type ImagePick,
  type Line,
  type Plan,
  type PlanAd,
  type PlanAsset,
  type PlanCampaign,
  type PlanDetails,
  type PlanGroup,
  type PlanOp,
} from "@/lib/campaign-plans";
import { checkPlan, indexIssues, type IssueIndex, type PlanIssue } from "@/lib/campaign-plan-checks";
import { budgetWorkedOut, dayText, displayUrlText, keywordsText, linesText } from "@/lib/campaign-plan-text";
import { adLinesOverLimit, assetLimitsApply, assetLinesOverLimit } from "@/lib/campaign-plan-ai";
import { ClaudeTools } from "@/components/campaign-plans/PlanAi";
import { PickThumb } from "@/components/campaign-plans/PickImages";

export type SaveOutcome = { ok: true } | { ok: false; error: string; code?: string; latest?: Plan };
export type SaveFn = (op: PlanOp) => Promise<SaveOutcome>;
// Claude's Rewrite and Fix in the editors, when Claude is set up.
export type EditorClaude = { planId: string; onUsage: (u: unknown) => void } | null;

type Conflict<S> = { kind: "changed"; theirs: S } | { kind: "gone" };

const MAX_LINES = 50;

// ---------- The sheet and its save ----------

function useSave<S>(save: SaveFn, find: (latest: Plan) => S | null, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict<S> | null>(null);
  async function run(op: PlanOp) {
    setBusy(true);
    setError(null);
    const r = await save(op);
    setBusy(false);
    if (r.ok) return onDone();
    if (r.code === "conflict" && r.latest) {
      const theirs = find(r.latest);
      return setConflict(theirs ? { kind: "changed", theirs } : { kind: "gone" });
    }
    if (r.code === "gone") return setConflict({ kind: "gone" });
    setError(r.error);
  }
  return { busy, error, setError, conflict, setConflict, run };
}

function EditorSheet({
  titleId,
  title,
  subtitle,
  touched,
  busy,
  error,
  conflict,
  what,
  onUseTheirs,
  onKeepMine,
  onAddBack,
  onSave,
  onClose,
  tools,
  locked = false,
  children,
}: {
  titleId: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  touched: boolean;
  busy: boolean;
  error: string | null;
  conflict: Conflict<unknown> | null;
  // "this campaign", "this ad group"
  what: string;
  onUseTheirs: () => void;
  onKeepMine: () => void;
  // Only where the section can be added back (null: not offered).
  onAddBack: (() => void) | null;
  onSave: () => void;
  onClose: () => void;
  // Claude's tools, above the fields.
  tools?: React.ReactNode;
  // While Claude works on the section: the fields, Save and closing wait.
  locked?: boolean;
  children: React.ReactNode;
}) {
  const close = () => {
    if (busy || locked) return;
    if (touched && !window.confirm("Close without saving your changes?")) return;
    onClose();
  };
  return (
    <Sheet
      titleId={titleId}
      title={title}
      subtitle={subtitle}
      onClose={close}
      busy={busy || locked}
      footer={
        <div className="space-y-3">
          {conflict?.kind === "changed" && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
              <p>{`Someone else saved ${what} since you opened it. Use their version, or save yours over it.`}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={onUseTheirs} disabled={busy} className={smallButton}>
                  Use their version
                </button>
                <button type="button" onClick={onKeepMine} disabled={busy} className={smallButton}>
                  Save mine over theirs
                </button>
              </div>
            </div>
          )}
          {conflict?.kind === "gone" && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
              <p>{`Someone else removed ${what} while you were editing it.`}</p>
              {onAddBack && (
                <button type="button" onClick={onAddBack} disabled={busy} className={`${smallButton} mt-2`}>
                  Add mine back
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {error && (
              <p className="mr-auto text-sm text-rose-700" role="alert">
                {error}
              </p>
            )}
            <button type="button" onClick={close} disabled={busy || locked} className={secondaryButton}>
              Cancel
            </button>
            <button type="button" onClick={onSave} disabled={busy || locked || conflict !== null} className={primaryButton}>
              {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}
              Save
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {tools}
        <fieldset disabled={locked} className="min-w-0 space-y-5">
          {children}
        </fieldset>
      </div>
    </Sheet>
  );
}

function Labeled({ id, label, hint, children }: { id: string; label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

function Issues({ issues }: { issues: PlanIssue[] | undefined }) {
  if (!issues?.length) return null;
  return (
    <div className="mt-1 space-y-0.5">
      {issues.map((i, n) => (
        <IssueLine key={n} issue={i} />
      ))}
    </div>
  );
}

function TextList({
  id,
  label,
  value,
  onChange,
  hint,
  rows = 4,
  placeholder,
  issues,
  maxLength,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: React.ReactNode;
  rows?: number;
  placeholder?: string;
  issues?: PlanIssue[];
  maxLength?: number;
}) {
  return (
    <Labeled id={id} label={label} hint={hint}>
      <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={rows} placeholder={placeholder} maxLength={maxLength} className={textareaClass} />
      <Issues issues={issues} />
    </Labeled>
  );
}

// ---------- Plan details ----------

type DetailsDraft = Omit<PlanDetails, "startDate" | "endDate" | "objectives" | "checklist"> & {
  startDate: string;
  endDate: string;
  objectives: string;
  checklist: string;
};

const detailsDraft = (d: PlanDetails): DetailsDraft => ({
  ...d,
  startDate: d.startDate ?? "",
  endDate: d.endDate ?? "",
  objectives: linesText(d.objectives),
  checklist: linesText(d.checklist),
});

function detailsValue(d: DetailsDraft, base: PlanDetails): PlanDetails {
  return cleanDetails({
    ...d,
    startDate: d.startDate || null,
    endDate: d.endDate || null,
    objectives: linesFromText(d.objectives, base.objectives),
    checklist: linesFromText(d.checklist, base.checklist),
  });
}

export function DetailsSheet({ plan, claude = null, save, onClose }: { plan: Plan; claude?: EditorClaude; save: SaveFn; onClose: () => void }) {
  const [base, setBase] = useState<PlanDetails>(() => planDetails(plan));
  const [draft, setDraft] = useState<DetailsDraft>(() => detailsDraft(planDetails(plan)));
  const [touched, setTouched] = useState(false);
  const [claudeBusy, setClaudeBusy] = useState(false);
  const s = useSave<PlanDetails>(save, (latest) => planDetails(latest), onClose);
  const set = (patch: Partial<DetailsDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setTouched(true);
  };

  function submit(expected: PlanDetails) {
    if (!draft.title.trim()) return s.setError("Give the plan a title.");
    if (draft.startDate && draft.endDate && draft.endDate < draft.startDate) return s.setError("The end date is before the start date.");
    void s.run({ op: "details", value: detailsValue(draft, expected), expected });
  }

  return (
    <EditorSheet
      titleId="plan-details-title"
      title="Plan details"
      touched={touched}
      busy={s.busy}
      error={s.error}
      conflict={s.conflict}
      what="the plan's details"
      onUseTheirs={() => {
        if (s.conflict?.kind !== "changed") return;
        setBase(s.conflict.theirs);
        setDraft(detailsDraft(s.conflict.theirs));
        setTouched(false);
        s.setConflict(null);
      }}
      onKeepMine={() => {
        if (s.conflict?.kind !== "changed") return;
        const theirs = s.conflict.theirs;
        setBase(theirs);
        s.setConflict(null);
        submit(theirs);
      }}
      onAddBack={null}
      onSave={() => submit(base)}
      onClose={onClose}
      locked={claudeBusy}
      tools={
        claude && (
          <ClaudeTools
            planId={claude.planId}
            target="details"
            what="the plan's details"
            current={() => detailsValue(draft, base)}
            overLimit={0}
            onResult={(v) => {
              setDraft(detailsDraft(cleanDetails(v)));
              setTouched(true);
            }}
            onUsage={claude.onUsage}
            onBusyChange={setClaudeBusy}
          />
        )
      }
    >
      <Labeled id="d-title" label="Title">
        <input id="d-title" value={draft.title} maxLength={TITLE_CHARS} onChange={(e) => set({ title: e.target.value })} className={inputClass} />
      </Labeled>
      <Labeled id="d-subtitle" label="Subtitle (optional)">
        <input id="d-subtitle" value={draft.subtitle} onChange={(e) => set({ subtitle: e.target.value })} placeholder="Google Ads and Meta" className={inputClass} />
      </Labeled>
      <div className="grid gap-3 sm:grid-cols-3">
        <Labeled id="d-start" label="Starts">
          <input id="d-start" type="date" min="2000-01-01" max="2100-12-31" value={draft.startDate} onChange={(e) => set({ startDate: e.target.value })} className={inputClass} />
        </Labeled>
        <Labeled id="d-end" label="Ends">
          <input id="d-end" type="date" min="2000-01-01" max="2100-12-31" value={draft.endDate} onChange={(e) => set({ endDate: e.target.value })} className={inputClass} />
        </Labeled>
        <Labeled id="d-currency" label="Budget currency">
          <input
            id="d-currency"
            value={draft.currency}
            maxLength={3}
            onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
            list="d-currencies"
            className={inputClass}
          />
          <datalist id="d-currencies">
            {["USD", "CAD", "EUR", "GBP", "AUD", "NZD"].map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Labeled>
      </div>
      <TextList
        id="d-summary"
        label="Executive summary"
        value={draft.summary}
        onChange={(v) => set({ summary: v })}
        rows={6}
        placeholder="What the campaigns are for, the offer, who they reach and when they run."
      />
      <TextList id="d-objectives" label="Objectives" value={draft.objectives} onChange={(v) => set({ objectives: v })} hint="One a line." rows={4} />
      <TextList
        id="d-measurement"
        label="Measurement and tracking"
        value={draft.measurement}
        onChange={(v) => set({ measurement: v })}
        rows={4}
        placeholder="The conversions that count, how they're tracked, and the UTM tags."
      />
      <Labeled id="d-checklist-title" label="Checklist title">
        <input id="d-checklist-title" value={draft.checklistTitle} onChange={(e) => set({ checklistTitle: e.target.value })} placeholder="Launch checklist" className={inputClass} />
      </Labeled>
      <TextList id="d-checklist" label="Checklist" value={draft.checklist} onChange={(v) => set({ checklist: v })} hint="One step a line." rows={5} />
      <TextList
        id="d-notes"
        label="Team notes"
        value={draft.internalNotes}
        onChange={(v) => set({ internalNotes: v })}
        hint="For your team only: never printed, and never shown to the client."
        rows={4}
      />
      {(claude || draft.brief) && (
        <TextList
          id="d-brief"
          label="Brief for VizionIQ"
          value={draft.brief}
          onChange={(v) => set({ brief: v })}
          maxLength={BRIEF_CHARS}
          hint="What VizionIQ writes the copy and rewrites from: what's promoted, the offer, budget, areas and landing pages. For your team only: never printed, and never shown to the client."
          rows={6}
        />
      )}
    </EditorSheet>
  );
}

// ---------- A campaign's settings ----------

type CampaignDraft = Omit<CampaignSettings, "budget" | "negatives" | "startDate" | "endDate"> & {
  budget: string;
  negatives: string;
  startDate: string;
  endDate: string;
};

const campaignDraft = (s: CampaignSettings): CampaignDraft => ({
  ...s,
  budget: s.budget === null ? "" : String(s.budget),
  negatives: keywordsText(s.negatives),
  startDate: s.startDate ?? "",
  endDate: s.endDate ?? "",
});

function campaignValue(d: CampaignDraft, base: CampaignSettings | null): CampaignSettings {
  return cleanCampaignSettings({
    ...d,
    budget: d.budget.trim() === "" ? null : d.budget,
    negatives: keywordsFromText(d.negatives, base?.negatives ?? []),
    startDate: d.startDate || null,
    endDate: d.endDate || null,
  });
}

const findCampaign = (plan: Plan, id: string) => plan.campaigns.find((c) => c.id === id) ?? null;

export function CampaignSheet({
  plan,
  campaignId,
  claude = null,
  save,
  onClose,
  onSaved,
}: {
  plan: Plan;
  // null: a new campaign.
  campaignId: string | null;
  claude?: EditorClaude;
  save: SaveFn;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const opened = campaignId ? findCampaign(plan, campaignId) : null;
  const [base, setBase] = useState<CampaignSettings | null>(() => (opened ? campaignSettings(opened) : null));
  const [draft, setDraft] = useState<CampaignDraft>(() => campaignDraft(opened ? campaignSettings(opened) : campaignSettings(blankCampaign("google"))));
  const [touched, setTouched] = useState(false);
  const [claudeBusy, setClaudeBusy] = useState(false);
  const s = useSave<CampaignSettings>(
    save,
    (latest) => {
      const c = findCampaign(latest, draft.id);
      return c ? campaignSettings(c) : null;
    },
    () => onSaved(draft.id)
  );
  const set = (patch: Partial<CampaignDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setTouched(true);
  };
  const spec = typeSpec(draft.platform, draft.type);

  const deferred = useDeferredValue(draft);
  // The value as it would save and its checks (one value, so new keywords'
  // ids match their notes).
  const { value: checked, issues } = useMemo(() => {
    const value = campaignValue(deferred, base);
    const current = findCampaign(plan, value.id);
    const campaign: PlanCampaign = { ...value, groups: current?.groups ?? [] };
    const others = plan.campaigns.filter((c) => c.id !== value.id);
    return { value, issues: indexIssues(checkPlan({ ...plan, campaigns: [...others, campaign] })) };
  }, [deferred, base, plan]);
  const own = issues.campaignOwn.get(draft.id) ?? [];

  function submit(expected: CampaignSettings | null, add: boolean) {
    if (draft.budget.trim() !== "" && campaignValue(draft, expected).budget === null) {
      return s.setError("Enter the budget as a number, like 25 or 1,250.");
    }
    if (draft.startDate && draft.endDate && draft.endDate < draft.startDate) return s.setError("The end date is before the start date.");
    const value = campaignValue(draft, expected);
    if (add) {
      const index = plan.campaigns.length;
      void s.run({ op: "campaign.add", value: { ...value, groups: [] }, index });
    } else if (expected) {
      void s.run({ op: "campaign.set", id: value.id, value, expected });
    }
  }

  const isNew = base === null;
  return (
    <EditorSheet
      titleId="campaign-editor-title"
      title={isNew ? "New campaign" : draft.name || "Campaign"}
      subtitle={!isNew ? `${PLATFORMS[draft.platform].label}: ${spec.label}` : undefined}
      touched={touched}
      busy={s.busy}
      error={s.error}
      conflict={s.conflict}
      what="this campaign"
      onUseTheirs={() => {
        if (s.conflict?.kind !== "changed") return;
        setBase(s.conflict.theirs);
        setDraft(campaignDraft(s.conflict.theirs));
        setTouched(false);
        s.setConflict(null);
      }}
      onKeepMine={() => {
        if (s.conflict?.kind !== "changed") return;
        const theirs = s.conflict.theirs;
        setBase(theirs);
        s.setConflict(null);
        submit(theirs, false);
      }}
      onAddBack={() => {
        s.setConflict(null);
        setBase(null);
        submit(null, true);
      }}
      onSave={() => submit(base, isNew)}
      onClose={onClose}
      locked={claudeBusy}
      tools={
        claude && (
          <ClaudeTools
            planId={claude.planId}
            target="campaign"
            what="this campaign"
            current={() => campaignValue(draft, base)}
            overLimit={assetLimitsApply(checked) ? assetLinesOverLimit(checked.assets).length : 0}
            onResult={(v) => {
              setDraft(campaignDraft({ ...cleanCampaignSettings(v), id: draft.id, platform: draft.platform, type: draft.type }));
              setTouched(true);
            }}
            onUsage={claude.onUsage}
            onBusyChange={setClaudeBusy}
          />
        )
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Labeled id="c-platform" label="Platform">
          <select
            id="c-platform"
            value={draft.platform}
            onChange={(e) => {
              const platform = e.target.value as Platform;
              set({ platform, type: CAMPAIGN_TYPES[platform].some((t) => t.id === draft.type) ? draft.type : CAMPAIGN_TYPES[platform][0].id });
            }}
            className={`${selectClass} w-full py-2`}
          >
            {PLATFORM_IDS.map((p) => (
              <option key={p} value={p}>
                {PLATFORMS[p].label}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled id="c-type" label="Campaign type">
          <select id="c-type" value={draft.type} onChange={(e) => set({ type: e.target.value })} className={`${selectClass} w-full py-2`}>
            {CAMPAIGN_TYPES[draft.platform].map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </Labeled>
      </div>
      <Labeled id="c-name" label={`${PLATFORMS[draft.platform].campaignLabel} name`}>
        <input
          id="c-name"
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="Garage_TaxFreeWeek_MA_Search"
          className={inputClass}
          autoComplete="off"
        />
        <Issues issues={own.filter((i) => i.where.field === "name")} />
      </Labeled>
      <label className="flex items-start gap-2 text-sm text-zinc-700">
        <input type="checkbox" checked={draft.existing} onChange={(e) => set({ existing: e.target.checked })} className="mt-0.5 h-4 w-4 accent-green-600" />
        <span>
          Already running
          <span className="block text-xs text-zinc-500">{"The plan adds to a campaign that's live now, so it doesn't need a budget or keywords here."}</span>
        </span>
      </label>
      <Labeled id="c-subtype" label="Subtype or goal (optional)">
        <input id="c-subtype" value={draft.subtype} onChange={(e) => set({ subtype: e.target.value })} placeholder="Drive conversions" className={inputClass} />
      </Labeled>

      <div className="grid gap-3 sm:grid-cols-2">
        <Labeled id="c-start" label="Starts" hint={!draft.startDate && plan.startDate ? `Empty: the plan's, ${dayText(plan.startDate)}` : undefined}>
          <input id="c-start" type="date" min="2000-01-01" max="2100-12-31" value={draft.startDate} onChange={(e) => set({ startDate: e.target.value })} className={inputClass} />
        </Labeled>
        <Labeled id="c-end" label="Ends" hint={!draft.endDate && plan.endDate ? `Empty: the plan's, ${dayText(plan.endDate)}` : undefined}>
          <input id="c-end" type="date" min="2000-01-01" max="2100-12-31" value={draft.endDate} onChange={(e) => set({ endDate: e.target.value })} className={inputClass} />
        </Labeled>
      </div>
      <Issues issues={own.filter((i) => i.where.field === "dates")} />
      <label className="flex items-center gap-2 text-sm text-zinc-700">
        <input type="checkbox" checked={draft.startPaused} onChange={(e) => set({ startPaused: e.target.checked })} className="h-4 w-4 accent-green-600" />
        Set it up paused, to turn on at launch
      </label>

      <div>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <Labeled id="c-budget" label={`Budget (${plan.currency})`}>
            <input
              id="c-budget"
              inputMode="decimal"
              value={draft.budget}
              onChange={(e) => set({ budget: e.target.value })}
              placeholder={draft.existing ? "Its current budget" : "25"}
              className={inputClass}
            />
          </Labeled>
          <Labeled id="c-period" label="Per">
            <select id="c-period" value={draft.budgetPeriod} onChange={(e) => set({ budgetPeriod: e.target.value as CampaignDraft["budgetPeriod"] })} className={`${selectClass} w-full py-2`}>
              {BUDGET_PERIODS.map((p) => (
                <option key={p} value={p}>
                  {BUDGET_PERIOD_LABELS[p]}
                </option>
              ))}
            </select>
          </Labeled>
        </div>
        <BudgetPreview value={checked} plan={plan} />
        <Issues issues={own.filter((i) => i.where.field === "budget")} />
      </div>
      <Labeled id="c-budget-note" label="Budget note (optional)">
        <input id="c-budget-note" value={draft.budgetNote} onChange={(e) => set({ budgetNote: e.target.value })} placeholder="Shared with the RI campaign" className={inputClass} />
      </Labeled>
      <Labeled id="c-bidding" label="Bid strategy">
        <input
          id="c-bidding"
          value={draft.bidding}
          onChange={(e) => set({ bidding: e.target.value })}
          list={BIDDING_OPTIONS[draft.platform].length > 0 ? "c-bidding-options" : undefined}
          className={inputClass}
          autoComplete="off"
        />
        <datalist id="c-bidding-options">
          {BIDDING_OPTIONS[draft.platform].map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
      </Labeled>
      <TextList id="c-goals" label="Conversion goals" value={draft.conversionGoals} onChange={(v) => set({ conversionGoals: v })} rows={2} placeholder="Phone call leads, quote form" />
      <Labeled id="c-url" label="Final URL">
        <input id="c-url" type="url" value={draft.finalUrl} onChange={(e) => set({ finalUrl: e.target.value })} placeholder="https://" className={inputClass} />
        <Issues issues={own.filter((i) => i.where.field === "finalUrl")} />
      </Labeled>
      <TextList id="c-locations" label="Locations" value={draft.locations} onChange={(v) => set({ locations: v })} rows={3} placeholder="Massachusetts, 30 miles around each showroom" />
      <TextList id="c-offer" label="Offer" value={draft.offer} onChange={(v) => set({ offer: v })} rows={3} placeholder="10% off, up to $500, through August 9" />
      {spec.negatives && (
        <TextList
          id="c-negatives"
          label="Negative keywords (campaign)"
          value={draft.negatives}
          onChange={(v) => set({ negatives: v })}
          rows={5}
          hint={
            <>
              One a line: <code>[exact]</code>, <code>&quot;phrase&quot;</code> or broad.
            </>
          }
          issues={issuesForList(issues.line, checked.negatives)}
        />
      )}
      {spec.assets && (
        <AssetsEditor
          assets={draft.assets}
          onChange={(assets) => set({ assets })}
          issues={issues.line}
          search={draft.platform === "google" || draft.platform === "microsoft"}
        />
      )}
      <TextList id="c-notes" label="Notes" value={draft.notes} onChange={(v) => set({ notes: v })} rows={4} placeholder="Brand guidelines, audiences to exclude, anything else to set up" />
      {own.filter((i) => !["name", "dates", "budget", "finalUrl"].includes(i.where.field ?? "")).length > 0 && (
        <div>
          <p className={labelClass}>Checks</p>
          <Issues issues={own.filter((i) => !["name", "dates", "budget", "finalUrl"].includes(i.where.field ?? ""))} />
        </div>
      )}
    </EditorSheet>
  );
}

// What the budget comes to as it's typed.
function BudgetPreview({ value, plan }: { value: CampaignSettings; plan: Plan }) {
  if (value.budget === null) return null;
  const text = budgetWorkedOut({ ...value, groups: [] }, plan);
  return text ? <p className="mt-1 text-xs text-zinc-500">{`That's ${text}.`}</p> : null;
}

// The issues of the items in a list edited as text, in the list's order.
function issuesForList(byLine: Map<string, PlanIssue[]>, items: { id: string }[]): PlanIssue[] {
  return items.flatMap((k) => byLine.get(k.id) ?? []);
}

function AssetsEditor({
  assets,
  onChange,
  issues,
  search,
}: {
  assets: PlanAsset[];
  onChange: (assets: PlanAsset[]) => void;
  issues: Map<string, PlanIssue[]>;
  search: boolean;
}) {
  const update = (id: string, patch: Partial<PlanAsset>) => onChange(assets.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  return (
    <div>
      <p className={labelClass}>Assets</p>
      <p className="mb-2 text-xs text-zinc-500">Sitelinks, callouts, structured snippets and promotions the campaign shows with its ads.</p>
      <div className="space-y-3">
        {assets.map((a) => {
          const fields = ASSET_FIELDS[a.kind];
          const limit = search ? (a.kind === "sitelink" ? SITELINK_CHARS : a.kind === "callout" ? CALLOUT_CHARS : null) : null;
          return (
            <div key={a.id} className="rounded-lg border border-zinc-200 p-3">
              <div className="flex items-center gap-2">
                <select
                  value={a.kind}
                  onChange={(e) => update(a.id, { kind: e.target.value as AssetKind })}
                  aria-label="Kind of asset"
                  className={selectClass}
                >
                  {ASSET_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {ASSET_LABELS[k]}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={() => onChange(assets.filter((x) => x.id !== a.id))} className={`${iconButton} ml-auto`} aria-label="Remove this asset" title="Remove">
                  <Trash2 size={15} aria-hidden />
                </button>
              </div>
              <div className="mt-2 space-y-2">
                <div className="flex items-center gap-2">
                  <input value={a.text} onChange={(e) => update(a.id, { text: e.target.value })} placeholder={fields.text} aria-label={fields.text} className={inputClass} />
                  {limit && <CharCounter text={a.text} limit={limit} />}
                </div>
                <textarea
                  value={a.detail}
                  onChange={(e) => update(a.id, { detail: e.target.value })}
                  placeholder={fields.detail}
                  aria-label={fields.detail}
                  rows={a.kind === "callout" ? 1 : 2}
                  className={textareaClass}
                />
                {fields.url && <input type="url" value={a.url} onChange={(e) => update(a.id, { url: e.target.value })} placeholder="Link (https://)" aria-label="Link" className={inputClass} />}
              </div>
              <Issues issues={issues.get(a.id)} />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {ASSET_KINDS.map((k) => (
          <button key={k} type="button" onClick={() => onChange([...assets, { id: newId(), kind: k, text: "", detail: "", url: "" }])} className={smallButton}>
            <Plus size={13} aria-hidden /> {ASSET_LABELS[k]}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- A group and its ads ----------

// The images Claude picked from the Media Library: remove one, or clear them
// so Claude picks again (Write with Claude, once the group is saved).
function PicksEditor({ picks, canAsk, onChange }: { picks: ImagePick[] | null; canAsk: boolean; onChange: (picks: ImagePick[] | null) => void }) {
  return (
    <div>
      <p className={labelClass}>{`From the Media Library${picks?.length ? ` (${picks.length})` : ""}`}</p>
      {picks === null ? (
        <p className="text-xs text-zinc-500">Write with VizionIQ, above the plan, picks images for it from the Media Library.</p>
      ) : picks.length === 0 ? (
        <p className="text-xs text-zinc-500">No images picked.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
          {picks.map((p) => (
            <li key={p.id} className="min-w-0">
              <div className="relative">
                <PickThumb pick={p} sizes="128px" small />
                <button
                  type="button"
                  onClick={() => onChange(picks.filter((x) => x.id !== p.id))}
                  className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-zinc-600 shadow-sm hover:text-rose-600"
                  aria-label={`Remove ${p.name}`}
                  title="Remove"
                >
                  <X size={14} aria-hidden />
                </button>
              </div>
              <p className="mt-1 truncate text-xs font-medium text-zinc-800" title={p.name}>
                {p.name}
              </p>
              {p.why && <p className="line-clamp-2 text-xs text-zinc-500">{p.why}</p>}
            </li>
          ))}
        </ul>
      )}
      {picks !== null && canAsk && (
        <button type="button" onClick={() => onChange(null)} className="mt-2 text-xs font-medium text-green-700 hover:underline">
          Ask VizionIQ to pick again
        </button>
      )}
    </div>
  );
}

type GroupDraft = Omit<PlanGroup, "keywords" | "negatives" | "searchThemes" | "images" | "videos"> & {
  keywords: string;
  negatives: string;
  searchThemes: string;
  images: string;
  videos: string;
};

const groupDraft = (g: PlanGroup, format: AdFormat): GroupDraft => ({
  ...g,
  keywords: keywordsText(g.keywords),
  negatives: keywordsText(g.negatives),
  searchThemes: linesText(g.searchThemes),
  images: linesText(g.images),
  videos: linesText(g.videos),
  // An asset group's text is one set: start it open.
  ads: format.singleAd && g.ads.length === 0 ? [blankAd()] : g.ads,
});

function groupValue(d: GroupDraft, base: PlanGroup | null): PlanGroup {
  return cleanGroup({
    ...d,
    keywords: keywordsFromText(d.keywords, base?.keywords ?? []),
    negatives: keywordsFromText(d.negatives, base?.negatives ?? []),
    searchThemes: linesFromText(d.searchThemes, base?.searchThemes ?? []),
    images: linesFromText(d.images, base?.images ?? []),
    videos: linesFromText(d.videos, base?.videos ?? []),
    ads: d.ads.filter((a) => !isBlankAd(a)),
  });
}

const findGroup = (plan: Plan, campaignId: string, id: string) => findCampaign(plan, campaignId)?.groups.find((g) => g.id === id) ?? null;

export function GroupSheet({
  plan,
  campaignId,
  groupId,
  claude = null,
  save,
  onClose,
  onSaved,
}: {
  plan: Plan;
  campaignId: string;
  // null: a new group.
  groupId: string | null;
  claude?: EditorClaude;
  save: SaveFn;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const campaign = findCampaign(plan, campaignId);
  const platform = campaign?.platform ?? "other";
  const type = campaign?.type ?? "other";
  const spec = typeSpec(platform, type);
  const format = adFormatOf(platform, type);
  const opened = groupId ? findGroup(plan, campaignId, groupId) : null;
  const [base, setBase] = useState<PlanGroup | null>(opened);
  const [draft, setDraft] = useState<GroupDraft>(() => groupDraft(opened ?? blankGroup(), format));
  const [touched, setTouched] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [claudeBusy, setClaudeBusy] = useState(false);
  const s = useSave<PlanGroup>(save, (latest) => findGroup(latest, campaignId, draft.id), () => onSaved(draft.id));
  const set = (patch: Partial<GroupDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setTouched(true);
  };
  const setAds = (fn: (ads: PlanAd[]) => PlanAd[]) => {
    setDraft((d) => ({ ...d, ads: fn(d.ads) }));
    setTouched(true);
  };

  const deferred = useDeferredValue(draft);
  // The group as it would save and its checks (one value, so new keywords'
  // ids match their notes).
  const { value, issues } = useMemo(() => {
    const v = groupValue(deferred, base);
    const c = findCampaign(plan, campaignId);
    if (!c) return { value: v, issues: indexIssues([]) };
    const groups = c.groups.some((g) => g.id === v.id) ? c.groups.map((g) => (g.id === v.id ? v : g)) : [...c.groups, v];
    return { value: v, issues: indexIssues(checkPlan({ ...plan, campaigns: [{ ...c, groups }] })) };
  }, [deferred, base, plan, campaignId]);

  function submit(expected: PlanGroup | null, add: boolean) {
    const v = groupValue(draft, expected);
    if (add) void s.run({ op: "group.add", campaignId, value: v });
    else if (expected) void s.run({ op: "group.set", campaignId, id: v.id, value: v, expected });
  }

  if (!campaign) {
    return (
      <Sheet titleId="group-editor-title" title="Campaign removed" onClose={onClose}>
        <p className="text-sm text-zinc-600">Someone else removed this campaign, with its groups.</p>
      </Sheet>
    );
  }

  const isNew = base === null;
  const noun = spec.groupLabel;
  const own = issues.groupOwn.get(draft.id) ?? [];
  const fieldIssues = (field: string) => own.filter((i) => i.where.field === field);
  const shows = (f: (typeof spec.groupFields)[number]) => spec.groupFields.includes(f);

  return (
    <EditorSheet
      titleId="group-editor-title"
      title={isNew ? `New ${noun.toLowerCase()}` : draft.name || noun}
      subtitle={campaign.name ? `In ${campaign.name}` : undefined}
      touched={touched}
      busy={s.busy}
      error={s.error}
      conflict={s.conflict}
      what={`this ${noun.toLowerCase()}`}
      onUseTheirs={() => {
        if (s.conflict?.kind !== "changed") return;
        setBase(s.conflict.theirs);
        setDraft(groupDraft(s.conflict.theirs, format));
        setTouched(false);
        s.setConflict(null);
      }}
      onKeepMine={() => {
        if (s.conflict?.kind !== "changed") return;
        const theirs = s.conflict.theirs;
        setBase(theirs);
        s.setConflict(null);
        submit(theirs, false);
      }}
      onAddBack={() => {
        s.setConflict(null);
        setBase(null);
        submit(null, true);
      }}
      onSave={() => submit(base, isNew)}
      onClose={onClose}
      locked={claudeBusy}
      tools={
        claude && (
          <ClaudeTools
            planId={claude.planId}
            target="group"
            campaignId={campaignId}
            what={`this ${noun.toLowerCase()}`}
            current={() => groupValue(draft, base)}
            overLimit={adLinesOverLimit(campaign, value.ads).length}
            onResult={(v) => {
              setDraft(groupDraft({ ...cleanGroup(v), id: draft.id }, format));
              setTouched(true);
            }}
            onUsage={claude.onUsage}
            onBusyChange={setClaudeBusy}
          />
        )
      }
    >
      <Labeled id="g-name" label={`${noun} name`}>
        <input id="g-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder={spec.groupLabel === "Ad set" ? "New leads: replacement" : "Playset sales"} className={inputClass} />
        <Issues issues={fieldIssues("name")} />
      </Labeled>
      {shows("focus") && (
        <Labeled id="g-focus" label="Focus (optional)">
          <input id="g-focus" value={draft.focus} onChange={(e) => set({ focus: e.target.value })} placeholder="What this group is about" className={inputClass} />
        </Labeled>
      )}
      {shows("keywords") && (
        <TextList
          id="g-keywords"
          label={`Keywords (${value.keywords.length})`}
          value={draft.keywords}
          onChange={(v) => set({ keywords: v })}
          rows={8}
          hint={
            <>
              One a line: <code>[exact]</code>, <code>&quot;phrase&quot;</code> or broad. Paste from Google Ads or a spreadsheet.
            </>
          }
          issues={[...fieldIssues("keywords"), ...issuesForList(issues.line, value.keywords)]}
        />
      )}
      {shows("negatives") && (
        <TextList
          id="g-negatives"
          label={`Negative keywords (${value.negatives.length})`}
          value={draft.negatives}
          onChange={(v) => set({ negatives: v })}
          rows={3}
          issues={issuesForList(issues.line, value.negatives)}
        />
      )}
      {shows("searchThemes") && (
        <TextList
          id="g-themes"
          label={`Search themes (${value.searchThemes.length})`}
          value={draft.searchThemes}
          onChange={(v) => set({ searchThemes: v })}
          rows={5}
          hint={platform === "google" ? `One a line, up to ${SEARCH_THEMES_MAX}.` : "One a line."}
          issues={fieldIssues("searchThemes")}
        />
      )}
      {shows("audience") && (
        <TextList
          id="g-audience"
          label={platform === "google" && type === "pmax" ? "Audience signal" : "Audience"}
          value={draft.audience}
          onChange={(v) => set({ audience: v })}
          rows={3}
          placeholder="Homeowners aged 35 to 70 in the service area, home improvement interests"
        />
      )}
      {shows("locations") && (
        <TextList id="g-locations" label="Locations (if not the campaign's)" value={draft.locations} onChange={(v) => set({ locations: v })} rows={2} />
      )}
      {shows("images") && (
        <TextList
          id="g-images"
          label={`Images (${value.images.length})`}
          value={draft.images}
          onChange={(v) => set({ images: v })}
          rows={3}
          hint="One a line: a file name or a link."
        />
      )}
      {shows("images") && (draft.picks !== null || claude) && <PicksEditor picks={draft.picks} canAsk={Boolean(claude)} onChange={(picks) => set({ picks })} />}
      {shows("videos") && (
        <TextList
          id="g-videos"
          label={`Videos (${value.videos.length})`}
          value={draft.videos}
          onChange={(v) => set({ videos: v })}
          rows={2}
          hint="One a line: a YouTube link or a file name."
          issues={fieldIssues("videos")}
        />
      )}
      {shows("notes") && <TextList id="g-notes" label="Notes" value={draft.notes} onChange={(v) => set({ notes: v })} rows={3} />}

      <div className="border-t border-zinc-200 pt-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-900">{format.singleAd ? format.adLabel : `Ads (${draft.ads.length})`}</h3>
        </div>
        <Issues issues={fieldIssues("ads")} />
        <div className="space-y-4">
          {draft.ads.map((ad, i) => (
            <AdEditor
              key={ad.id}
              ad={ad}
              index={i}
              count={draft.ads.length}
              format={format}
              campaign={campaign}
              issues={issues}
              focusId={focusId}
              onFocusLine={setFocusId}
              onChange={(next) => setAds((ads) => ads.map((a) => (a.id === ad.id ? next : a)))}
              onRemove={() => {
                if (!isBlankAd(ad) && !window.confirm(`Remove ${ad.name ? `"${ad.name}"` : `ad ${i + 1}`}?`)) return;
                setAds((ads) => ads.filter((a) => a.id !== ad.id));
              }}
              onDuplicate={() =>
                setAds((ads) => {
                  const copy = cleanGroup({ ads: [ad] }).ads[0];
                  const fresh: PlanAd = {
                    ...copy,
                    id: newId(),
                    name: ad.name ? `${ad.name} (copy)` : "",
                    fields: Object.fromEntries(Object.entries(copy.fields).map(([k, lines]) => [k, (lines ?? []).map((l) => ({ ...l, id: newId() }))])),
                  };
                  const next = ads.slice();
                  next.splice(i + 1, 0, fresh);
                  return next;
                })
              }
              onMove={(dir) =>
                setAds((ads) => {
                  const next = ads.slice();
                  const [item] = next.splice(i, 1);
                  next.splice(Math.max(0, Math.min(next.length, i + dir)), 0, item);
                  return next;
                })
              }
            />
          ))}
        </div>
        {!(format.singleAd && draft.ads.length >= 1) && draft.ads.length < MAX_ADS && (
          <button type="button" onClick={() => setAds((ads) => [...ads, blankAd()])} className={`${secondaryButton} mt-3`}>
            <Plus size={14} aria-hidden /> {`Add ${format.adLabel.toLowerCase()}`}
          </button>
        )}
      </div>
      {own.filter((i) => !["name", "keywords", "searchThemes", "videos", "ads"].includes(i.where.field ?? "")).length > 0 && (
        <div>
          <p className={labelClass}>Checks</p>
          <Issues issues={own.filter((i) => !["name", "keywords", "searchThemes", "videos", "ads"].includes(i.where.field ?? ""))} />
        </div>
      )}
    </EditorSheet>
  );
}

function AdEditor({
  ad,
  index,
  count: total,
  format,
  campaign,
  issues,
  focusId,
  onFocusLine,
  onChange,
  onRemove,
  onDuplicate,
  onMove,
}: {
  ad: PlanAd;
  index: number;
  count: number;
  format: AdFormat;
  campaign: PlanCampaign;
  issues: IssueIndex;
  focusId: string | null;
  onFocusLine: (id: string) => void;
  onChange: (ad: PlanAd) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const set = (patch: Partial<PlanAd>) => onChange({ ...ad, ...patch });
  const url = ad.finalUrl || campaign.finalUrl;
  const shown = format.pathChars ? displayUrlText(url, ad.paths) : "";
  const adIssues = (field: string) => issues.ad.get(`${ad.id}:${field}`) ?? [];
  const label = format.singleAd ? format.adLabel : ad.name || `Ad ${index + 1}`;
  return (
    <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-800">{label}</span>
        {!format.singleAd && (
          <>
            <button type="button" onClick={() => onMove(-1)} disabled={index === 0} className={iconButton} aria-label={`Move ${label} up`} title="Move up">
              <ArrowUp size={15} aria-hidden />
            </button>
            <button type="button" onClick={() => onMove(1)} disabled={index === total - 1} className={iconButton} aria-label={`Move ${label} down`} title="Move down">
              <ArrowDown size={15} aria-hidden />
            </button>
            <button type="button" onClick={onDuplicate} disabled={total >= MAX_ADS} className={iconButton} aria-label={`Duplicate ${label}`} title="Duplicate">
              <CopyPlus size={15} aria-hidden />
            </button>
          </>
        )}
        <button type="button" onClick={onRemove} className={iconButton} aria-label={`Remove ${label}`} title="Remove">
          <Trash2 size={15} aria-hidden />
        </button>
      </div>
      <div className="mt-2 space-y-3">
        {!format.singleAd && (
          <input value={ad.name} onChange={(e) => set({ name: e.target.value })} placeholder={`Name (optional): Ad ${index + 1}`} aria-label="Ad name" className={inputClass} />
        )}
        <div>
          <input
            type="url"
            value={ad.finalUrl}
            onChange={(e) => set({ finalUrl: e.target.value })}
            placeholder={campaign.finalUrl ? `Final URL: ${campaign.finalUrl}` : "Final URL (https://)"}
            aria-label="Final URL"
            className={inputClass}
          />
          <Issues issues={adIssues("finalUrl")} />
        </div>
        {format.pathChars && (
          <div>
            <div className="grid gap-2 sm:grid-cols-2">
              {[0, 1].map((i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={ad.paths[i]}
                    onChange={(e) => set({ paths: (i === 0 ? [e.target.value, ad.paths[1]] : [ad.paths[0], e.target.value]) as [string, string] })}
                    placeholder={`Path ${i + 1}`}
                    aria-label={`Display path ${i + 1}`}
                    className={inputClass}
                  />
                  <CharCounter text={ad.paths[i]} limit={format.pathChars} />
                </div>
              ))}
            </div>
            {shown && <p className="mt-1 text-xs text-zinc-500">{`Shows as ${shown}`}</p>}
            <Issues issues={adIssues("paths")} />
          </div>
        )}
        {format.fields.map((spec) => (
          <LinesEditor
            key={spec.key}
            spec={spec}
            lines={ad.fields[spec.key] ?? []}
            issues={issues.line}
            fieldIssues={adIssues(spec.key)}
            focusId={focusId}
            onFocusLine={onFocusLine}
            onChange={(lines) => set({ fields: { ...ad.fields, [spec.key]: lines } })}
          />
        ))}
        {format.cta && (
          <div>
            <div className="flex items-center gap-2">
              <input
                value={ad.cta}
                onChange={(e) => set({ cta: e.target.value })}
                placeholder="Call to action"
                aria-label="Call to action"
                list={format.ctaOptions ? `cta-${format.id}` : undefined}
                className={inputClass}
                autoComplete="off"
              />
              {format.ctaChars && <CharCounter text={ad.cta} limit={format.ctaChars} />}
            </div>
            {format.ctaOptions && (
              <datalist id={`cta-${format.id}`}>
                {format.ctaOptions.map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            )}
            <Issues issues={adIssues("cta")} />
          </div>
        )}
        {!format.pathChars && (
          <textarea
            value={ad.creative}
            onChange={(e) => set({ creative: e.target.value })}
            placeholder="Image or video: a file name or link"
            aria-label="Image or video"
            rows={1}
            className={textareaClass}
          />
        )}
        <textarea value={ad.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Notes (optional)" aria-label="Ad notes" rows={1} className={textareaClass} />
        <Issues issues={issues.ad.get(ad.id)} />
      </div>
    </div>
  );
}

// "3 to 15, 30 characters each"
function limitText(spec: FieldSpec): string {
  const n = spec.min === spec.max ? `${spec.max}` : spec.min === 0 ? `up to ${spec.max}` : `${spec.min} to ${spec.max}`;
  const chars = spec.chars !== null ? `, ${spec.chars} characters each` : spec.recommended ? `, about ${spec.recommended} characters each` : "";
  return `${n}${chars}`;
}

function LinesEditor({
  spec,
  lines,
  issues,
  fieldIssues,
  focusId,
  onFocusLine,
  onChange,
}: {
  spec: FieldSpec;
  lines: Line[];
  issues: Map<string, PlanIssue[]>;
  fieldIssues: PlanIssue[];
  focusId: string | null;
  onFocusLine: (id: string) => void;
  onChange: (lines: Line[]) => void;
}) {
  const long = spec.key === "primaryText";
  const add = (at: number, texts: string[]) => {
    const fresh = texts.map((text) => ({ id: newId(), text }));
    const next = lines.slice();
    next.splice(at, 0, ...fresh);
    onChange(next.slice(0, MAX_LINES));
    if (fresh.length > 0) onFocusLine(fresh[fresh.length - 1].id);
  };
  // Pasting several lines into one fills it and adds the rest after it.
  const paste = (e: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>, i: number) => {
    if (long) return;
    const parts = splitLines(e.clipboardData.getData("text"));
    if (parts.length < 2) return;
    e.preventDefault();
    const empty = lines[i].text.trim() === "";
    const next = lines.slice();
    if (empty) next[i] = { ...next[i], text: parts[0] };
    const rest = (empty ? parts.slice(1) : parts).map((text) => ({ id: newId(), text }));
    next.splice(i + 1, 0, ...rest);
    onChange(next.slice(0, MAX_LINES));
  };
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-zinc-700">
          {spec.label} <span className="font-normal text-zinc-500">{`(${lines.filter((l) => l.text.trim()).length}; ${limitText(spec)})`}</span>
        </p>
      </div>
      <Issues issues={fieldIssues} />
      <ol className="mt-1 space-y-1.5">
        {lines.map((line, i) => (
          <li key={line.id}>
            <div className="flex items-start gap-2">
              <span className="w-5 shrink-0 pt-2 text-right text-xs tabular-nums text-zinc-400">{i + 1}</span>
              {long ? (
                <textarea
                  value={line.text}
                  onChange={(e) => onChange(lines.map((l) => (l.id === line.id ? { ...l, text: e.target.value } : l)))}
                  aria-label={`${spec.one} ${i + 1}`}
                  rows={3}
                  autoFocus={line.id === focusId}
                  className={textareaClass}
                />
              ) : (
                <input
                  value={line.text}
                  onChange={(e) => onChange(lines.map((l) => (l.id === line.id ? { ...l, text: e.target.value } : l)))}
                  onPaste={(e) => paste(e, i)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      add(i + 1, [""]);
                    }
                  }}
                  aria-label={`${spec.one} ${i + 1}`}
                  autoFocus={line.id === focusId}
                  className={inputClass}
                />
              )}
              <span className="pt-2">
                <CharCounter text={line.text} limit={spec.chars} recommended={spec.recommended} />
              </span>
              <button type="button" onClick={() => onChange(lines.filter((l) => l.id !== line.id))} className={`${iconButton} mt-1`} aria-label={`Remove ${spec.one.toLowerCase()} ${i + 1}`}>
                <X size={14} aria-hidden />
              </button>
            </div>
            <div className="pl-7">
              <Issues issues={issues.get(line.id)} />
            </div>
          </li>
        ))}
      </ol>
      {lines.length < MAX_LINES && (
        <button type="button" onClick={() => add(lines.length, [""])} className={`${smallButton} mt-2`}>
          <Plus size={13} aria-hidden /> {`Add ${spec.one.toLowerCase()}`}
        </button>
      )}
    </div>
  );
}
