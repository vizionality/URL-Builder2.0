"use client";

// The plan as it reads and prints, in the order the agency's plans have
// always been laid out: the summary, objectives and measurement, the budget,
// then each campaign with its settings, assets and groups, each group's
// keywords and ads, and the checklist. The checks' notes sit under what they're
// about (on screen only); team notes and the history never print. The client's
// review page shows the same document (audience "client": no checks, team
// notes or editing), and both put the review's comments beside and under each
// part and line (`notes`), never in print. The images Claude picked from the
// Media Library show in their ad groups (their views from `PickViewsProvider`).
import { createContext, useContext, useRef } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, CopyPlus, Pencil, Plus, Trash2 } from "lucide-react";
import {
  CharCounter,
  CopyButton,
  Field,
  IssueCount,
  IssueLine,
  PlanStatusBadge,
  PlatformChip,
  iconButton,
  secondaryButton,
} from "@/components/campaign-plans/ui";
import { ASSET_LABELS, PLATFORMS, adFormatOf, typeSpec, type AdFormat, type AssetKind, type FieldSpec } from "@/lib/campaign-plan-specs";
import {
  DAYS_PER_MONTH,
  MAX_CAMPAIGNS,
  MAX_GROUPS,
  STATUS_LABELS,
  budgetSummary,
  campaignBudget,
  campaignDates,
  formatKeyword,
  planDates,
  type ImagePick,
  type Keyword,
  type Line,
  type Plan,
  type PlanAd,
  type PlanAsset,
  type PlanCampaign,
  type PlanGroup,
  type PlanStatus,
} from "@/lib/campaign-plans";
import { isHttpUrl, type IssueIndex, type PlanIssue } from "@/lib/campaign-plan-checks";
import { budgetText, budgetWorkedOut, dateRangeText, dayText, displayUrlText, keywordsText, linesText } from "@/lib/campaign-plan-text";
import { formatMoney } from "@/lib/google-ads-report";
import { formatWhen } from "@/lib/dates";
import { targetOf } from "@/lib/campaign-plan-review";
import { PickThumb, pickGone, usePickViews } from "@/components/campaign-plans/PickImages";
import type { PlanEvent, PlanRecord } from "@/lib/campaign-plan-store";

export type PlanActions = {
  canEdit: boolean;
  busy: boolean;
  editDetails: () => void;
  addCampaign: () => void;
  editCampaign: (id: string) => void;
  moveCampaign: (id: string, dir: -1 | 1) => void;
  duplicateCampaign: (id: string) => void;
  removeCampaign: (id: string) => void;
  addGroup: (campaignId: string) => void;
  editGroup: (campaignId: string, id: string) => void;
  moveGroup: (campaignId: string, id: string, dir: -1 | 1) => void;
  duplicateGroup: (campaignId: string, id: string) => void;
  removeGroup: (campaignId: string, id: string) => void;
};

// The review's comments on the plan: a control beside each part and line (to
// comment, or a count of the comments on it) and what shows under it (its
// threads, a comment being written). By target (lib/campaign-plan-review.ts).
export type PlanNotes = {
  control: (target: string, label: string) => React.ReactNode;
  below: (target: string) => React.ReactNode;
};

const NotesContext = createContext<PlanNotes | null>(null);

// The client's copy leaves out the team's tools (copy buttons, character counts).
const ClientContext = createContext(false);

function NoteControl({ target, label }: { target: string; label: string }) {
  const notes = useContext(NotesContext);
  const node = notes ? notes.control(target, label) : null;
  return node ? <span className="shrink-0 print:hidden">{node}</span> : null;
}

// A list's copy button, in Google Ads' paste format: the team's only.
function ListCopy({ text, label }: { text: string; label: string }) {
  return useContext(ClientContext) ? null : <CopyButton text={text} label={label} />;
}

function NoteBelow({ target }: { target: string }) {
  const notes = useContext(NotesContext);
  const node = notes?.below(target);
  return node ? <div className="print:hidden">{node}</div> : null;
}

// A part's heading with its comment control.
function Heading({ target, children, label }: { target: string; children: string; label?: string }) {
  return (
    <div className="flex items-start justify-between gap-2 break-after-avoid">
      <h3 className="text-base font-semibold text-zinc-900">{children}</h3>
      <NoteControl target={target} label={label ?? children} />
    </div>
  );
}

// One line of the plan (`pl-<id>`, for Show in plan): the line itself (`head`,
// laid out in a row), its comment control at the end, then the checks' notes
// (`children`) and its comments. In a grid, `wide` lets it take the whole row
// while comments show under it.
function NotedLine({
  id,
  label,
  className = "",
  wide = "",
  indent = "",
  head,
  children,
}: {
  id: string;
  label: string;
  className?: string;
  wide?: string;
  indent?: string;
  head: React.ReactNode;
  children?: React.ReactNode;
}) {
  const notes = useContext(NotesContext);
  const target = targetOf.line(id);
  const control = notes ? notes.control(target, label) : null;
  const below = notes ? notes.below(target) : null;
  return (
    <li id={`pl-${id}`} className={`scroll-mt-24 ${className} ${below ? wide : ""}`}>
      <div className="flex items-start gap-2">
        {head}
        {control && <span className="shrink-0 print:hidden">{control}</span>}
      </div>
      {(children || below) && (
        <div className={indent || undefined}>
          {children}
          {below && <div className="print:hidden">{below}</div>}
        </div>
      )}
    </li>
  );
}

const card = "rounded-xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-6 print:rounded-none print:border-0 print:p-0 print:shadow-none";
const subhead = "text-xs font-semibold uppercase tracking-wide text-zinc-500 break-after-avoid";
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function Issues({ issues }: { issues: PlanIssue[] | undefined }) {
  if (!issues?.length) return null;
  return (
    <div className="mt-1 space-y-0.5 print:hidden">
      {issues.map((i, n) => (
        <IssueLine key={n} issue={i} />
      ))}
    </div>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600">{children}</span>;
}

// A link people can open; anything else as text.
function MaybeLink({ text }: { text: string }) {
  if (!isHttpUrl(text)) return <>{text}</>;
  return (
    <a href={text} target="_blank" rel="noopener noreferrer" className="text-green-700 underline-offset-2 hover:underline print:text-zinc-800">
      {text}
    </a>
  );
}

// Edit, move, duplicate and delete, for a campaign or a group.
function ItemActions({
  what,
  index,
  total,
  max,
  busy,
  onEdit,
  onMove,
  onDuplicate,
  onRemove,
}: {
  what: string;
  index: number;
  total: number;
  max: number;
  busy: boolean;
  onEdit: () => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-0.5 print:hidden">
      <button type="button" onClick={onEdit} disabled={busy} className={iconButton} aria-label={`Edit ${what}`} title="Edit">
        <Pencil size={15} aria-hidden />
      </button>
      <button type="button" onClick={() => onMove(-1)} disabled={busy || index === 0} className={iconButton} aria-label={`Move ${what} up`} title="Move up">
        <ArrowUp size={15} aria-hidden />
      </button>
      <button type="button" onClick={() => onMove(1)} disabled={busy || index === total - 1} className={iconButton} aria-label={`Move ${what} down`} title="Move down">
        <ArrowDown size={15} aria-hidden />
      </button>
      <button type="button" onClick={onDuplicate} disabled={busy || total >= max} className={iconButton} aria-label={`Duplicate ${what}`} title="Duplicate">
        <CopyPlus size={15} aria-hidden />
      </button>
      <button type="button" onClick={onRemove} disabled={busy} className={`${iconButton} hover:text-rose-600`} aria-label={`Delete ${what}`} title="Delete">
        <Trash2 size={15} aria-hidden />
      </button>
    </div>
  );
}

export function PlanDocument({
  plan,
  status,
  clientName,
  issues,
  actions,
  today,
  audience = "team",
  notes = null,
}: {
  plan: Plan;
  // Null: no status badge (the client's page says where the plan stands).
  status: PlanStatus | null;
  clientName: string;
  issues: IssueIndex;
  actions: PlanActions;
  today: string;
  audience?: "team" | "client";
  notes?: PlanNotes | null;
}) {
  const { start, end } = planDates(plan);
  const dates = dateRangeText(start, end);
  const a = actions;
  const hasOverview = Boolean(plan.summary || plan.objectives.length || plan.measurement);
  return (
    <NotesContext.Provider value={notes}>
    <ClientContext.Provider value={audience === "client"}>
    <div className="report-print space-y-6 print:space-y-8">
      <header id="plan-top" className="scroll-mt-4">
        {clientName && <p className="text-sm font-medium text-green-700">{clientName}</p>}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <h2 className="min-w-64 flex-1 text-2xl font-semibold text-zinc-900 wrap-anywhere print:min-w-0">{plan.title}</h2>
          <NoteControl target="plan" label="the whole plan" />
          {(status || a.canEdit) && (
            <div className="flex items-center gap-2 print:hidden">
              {status && <PlanStatusBadge status={status} />}
              {a.canEdit && (
                <button type="button" onClick={a.editDetails} disabled={a.busy} className={secondaryButton}>
                  <Pencil size={14} aria-hidden /> Edit details
                </button>
              )}
            </div>
          )}
        </div>
        {plan.subtitle && <p className="mt-1 text-base text-zinc-600">{plan.subtitle}</p>}
        <p className="mt-1 text-sm text-zinc-500">
          {[dates, count(plan.campaigns.length, "campaign")].filter(Boolean).join(", ")}
        </p>
        <Issues issues={issues.plan} />
      </header>

      {(hasOverview || a.canEdit) && (
        <section className={`${card} space-y-5 ${hasOverview ? "" : "print:hidden"}`}>
          {!hasOverview && (
            <p className="text-sm text-zinc-500">
              {"Add an executive summary, the objectives and how results are measured: they open the plan the client reads."}
              <button type="button" onClick={a.editDetails} className="ml-2 font-medium text-green-700 hover:underline">
                Add them
              </button>
            </p>
          )}
          {plan.summary && (
            <div id="plan-summary" className="scroll-mt-4">
              <Heading target="summary">Executive summary</Heading>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-700">{plan.summary}</p>
              <NoteBelow target="summary" />
            </div>
          )}
          {plan.objectives.length > 0 && (
            <div id="plan-objectives" className="scroll-mt-4">
              <Heading target="objectives">Objectives</Heading>
              <NoteBelow target="objectives" />
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-700">
                {plan.objectives.map((o, i) => (
                  <li key={o.id} id={`pl-${o.id}`} className="scroll-mt-24">
                    <div className="flex items-start gap-2">
                      <span className="min-w-0 flex-1 wrap-anywhere">{o.text}</span>
                      <NoteControl target={targetOf.line(o.id)} label={`objective ${i + 1}`} />
                    </div>
                    <NoteBelow target={targetOf.line(o.id)} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {plan.measurement && (
            <div id="plan-measurement" className="scroll-mt-4">
              <Heading target="measurement">Measurement and tracking</Heading>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-700">{plan.measurement}</p>
              <NoteBelow target="measurement" />
            </div>
          )}
        </section>
      )}

      <BudgetCard plan={plan} />

      {plan.campaigns.map((c, i) => (
        <CampaignSection key={c.id} plan={plan} campaign={c} index={i} issues={issues} actions={a} />
      ))}

      {a.canEdit && (
        <div className="print:hidden">
          {plan.campaigns.length === 0 && (
            <p className="mb-3 text-sm text-zinc-500">No campaigns yet. Add the first: its platform and type decide the fields and checks its ads get.</p>
          )}
          <button type="button" onClick={a.addCampaign} disabled={a.busy || plan.campaigns.length >= MAX_CAMPAIGNS} className={secondaryButton}>
            <Plus size={15} aria-hidden /> Add campaign
          </button>
        </div>
      )}

      {plan.checklist.length > 0 && (
        <section id="plan-checklist" className={`${card} scroll-mt-4`}>
          <Heading target="checklist">{plan.checklistTitle || "Launch checklist"}</Heading>
          <NoteBelow target="checklist" />
          <ul className="mt-3 space-y-1.5 text-sm text-zinc-700">
            {plan.checklist.map((item, i) => (
              <li key={item.id} id={`pl-${item.id}`} className="scroll-mt-24">
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 inline-block h-3.5 w-3.5 shrink-0 rounded-sm border border-zinc-400" aria-hidden />
                  <span className="min-w-0 flex-1 wrap-anywhere">{item.text}</span>
                  <NoteControl target={targetOf.line(item.id)} label={`checklist item ${i + 1}`} />
                </div>
                <div className="pl-5">
                  <NoteBelow target={targetOf.line(item.id)} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {audience === "team" && (plan.internalNotes || plan.brief || a.canEdit) && (
        <section className={`${card} print:hidden`}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-zinc-900">Team notes</h3>
            <span className="text-xs text-zinc-500">Not printed, never shown to the client</span>
          </div>
          {plan.internalNotes ? (
            <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-700 wrap-anywhere">{plan.internalNotes}</p>
          ) : (
            <p className="mt-2 text-sm text-zinc-400">None yet. Edit details to add them.</p>
          )}
          {plan.brief && (
            <details className="mt-3 rounded-lg border border-zinc-200 px-3 py-2">
              <summary className="cursor-pointer text-sm font-medium text-zinc-700">Brief for VizionIQ</summary>
              <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-700 wrap-anywhere">{plan.brief}</p>
            </details>
          )}
        </section>
      )}

      <p className="hidden border-t border-zinc-200 pt-3 text-xs text-zinc-500 print:block">{`Prepared on ${dayText(today)}.`}</p>
    </div>
    </ClientContext.Provider>
    </NotesContext.Provider>
  );
}

// ---------- Budget ----------

function BudgetCard({ plan }: { plan: Plan }) {
  if (plan.campaigns.length === 0) return null;
  const summary = budgetSummary(plan);
  const money = (v: number | null) => (v === null ? "" : formatMoney(v, plan.currency, "text"));
  const missing = summary.total.campaigns - summary.total.withBudget;
  const th = "whitespace-nowrap py-2 pr-4 text-left text-xs font-semibold text-zinc-500";
  const num = "whitespace-nowrap py-2 pr-4 text-right text-sm tabular-nums text-zinc-700";
  const budgetCell = (c: PlanCampaign) =>
    c.budget !== null ? budgetText(c, plan.currency) : c.existing ? "Its current budget" : <span className="text-zinc-400">Not set</span>;
  const totals = [
    ...(summary.byPlatform.length > 1 ? summary.byPlatform.map((p) => ({ key: p.platform, label: p.label, monthly: p.monthly, flight: p.flight, strong: false })) : []),
    { key: "total", label: "Total", monthly: summary.total.monthly, flight: summary.total.flight, strong: true },
  ];
  return (
    <section id="plan-budget" className={`${card} scroll-mt-4`}>
      <Heading target="budget">Budget</Heading>
      <NoteBelow target="budget" />
      {/* Phones: one campaign a row, then the totals. */}
      <ul className="mt-2 divide-y divide-zinc-100 sm:hidden print:hidden">
        {plan.campaigns.map((c) => {
          const { start, end } = campaignDates(c, plan);
          const worked = c.budget !== null ? budgetWorkedOut(c, plan) : "";
          return (
            <li key={c.id} className="py-2.5">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 text-sm font-medium text-zinc-800 wrap-anywhere">{c.name || "Untitled campaign"}</span>
                <span className="shrink-0 text-right text-sm text-zinc-700">{budgetCell(c)}</span>
              </div>
              <p className="mt-0.5 text-xs text-zinc-500">{[PLATFORMS[c.platform].label, dateRangeText(start, end)].filter(Boolean).join(", ")}</p>
              {worked && <p className="mt-0.5 text-xs text-zinc-500">{worked}</p>}
            </li>
          );
        })}
      </ul>
      <table className="w-full border-t border-zinc-200 sm:hidden print:hidden">
        <thead>
          <tr>
            <td />
            <th scope="col" className={`${th} text-right`}>
              A month
            </th>
            <th scope="col" className={`${th} pr-0 text-right`}>
              For the dates
            </th>
          </tr>
        </thead>
        <tbody>
          {totals.map((t) => (
            <tr key={t.key}>
              <th scope="row" className={`py-1.5 pr-4 text-left text-sm ${t.strong ? "font-semibold text-zinc-900" : "font-normal text-zinc-600"}`}>
                {t.label}
              </th>
              <td className={`${num} ${t.strong ? "font-semibold text-zinc-900" : ""}`}>{money(t.monthly)}</td>
              <td className={`${num} pr-0 ${t.strong ? "font-semibold text-zinc-900" : ""}`}>{money(t.flight)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 hidden overflow-x-auto sm:block print:block print:overflow-visible">
        <table className="w-full min-w-[560px] print:min-w-0">
          <thead className="border-b border-zinc-200">
            <tr>
              <th scope="col" className={th}>
                Campaign
              </th>
              <th scope="col" className={th}>
                Dates
              </th>
              <th scope="col" className={th}>
                Budget
              </th>
              <th scope="col" className={`${th} text-right`}>
                A month
              </th>
              <th scope="col" className={`${th} text-right`}>
                For its dates
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {plan.campaigns.map((c) => {
              const b = campaignBudget(c, plan);
              const { start, end } = campaignDates(c, plan);
              return (
                <tr key={c.id}>
                  <td className="min-w-44 py-2 pr-4 text-sm text-zinc-800 print:min-w-0">
                    <span className="block font-medium wrap-anywhere">{c.name || "Untitled campaign"}</span>
                    <span className="text-xs text-zinc-500">{PLATFORMS[c.platform].label}</span>
                  </td>
                  <td className="whitespace-nowrap py-2 pr-4 text-sm text-zinc-600">{dateRangeText(start, end)}</td>
                  <td className="py-2 pr-4 text-sm text-zinc-700">{budgetCell(c)}</td>
                  <td className={num}>{b.monthly !== null ? money(b.monthly) : c.budget !== null ? <span className="text-xs text-zinc-400">Needs dates</span> : ""}</td>
                  <td className={num}>{b.flight !== null ? money(b.flight) : c.budget !== null ? <span className="text-xs text-zinc-400">Needs dates</span> : ""}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t border-zinc-200">
            {totals.map((t) => (
              <tr key={t.key}>
                <td colSpan={3} className={`py-1.5 pr-4 text-sm ${t.strong ? "font-semibold text-zinc-900" : "text-zinc-600"}`}>
                  {t.label}
                </td>
                <td className={`${num} ${t.strong ? "font-semibold text-zinc-900" : ""}`}>{money(t.monthly)}</td>
                <td className={`${num} ${t.strong ? "font-semibold text-zinc-900" : ""}`}>{money(t.flight)}</td>
              </tr>
            ))}
          </tfoot>
        </table>
      </div>
      <p className="mt-3 text-xs text-zinc-500">
        {`A daily budget counts ${DAYS_PER_MONTH} days a month, the average month Google Ads uses.`}
        {missing > 0 && ` ${count(missing, "campaign has", "campaigns have")} no budget here, so the totals leave ${missing === 1 ? "it" : "them"} out.`}
      </p>
    </section>
  );
}

// ---------- A campaign ----------

function CampaignSection({ plan, campaign: c, index, issues, actions: a }: { plan: Plan; campaign: PlanCampaign; index: number; issues: IssueIndex; actions: PlanActions }) {
  const spec = typeSpec(c.platform, c.type);
  const format = adFormatOf(c.platform, c.type);
  const label = c.name || `Untitled ${PLATFORMS[c.platform].campaignLabel.toLowerCase()}`;
  const { start, end } = campaignDates(c, plan);
  const worked = c.budget !== null ? budgetWorkedOut(c, plan) : "";
  return (
    <section id={`pc-${c.id}`} className={`${card} scroll-mt-4`}>
      <div className="flex flex-wrap items-start gap-2 break-inside-avoid break-after-avoid">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <PlatformChip platform={c.platform} type={c.type} />
            {c.existing && <Tag>Already running</Tag>}
            {c.startPaused && <Tag>Set up paused</Tag>}
            <IssueCount issues={issues.allCampaign.get(c.id) ?? []} />
          </div>
          <h3 className="mt-1.5 text-lg font-semibold text-zinc-900 wrap-anywhere">{label}</h3>
        </div>
        <NoteControl target={targetOf.campaign(c.id)} label={label} />
        {a.canEdit && (
          <ItemActions
            what={label}
            index={index}
            total={plan.campaigns.length}
            max={MAX_CAMPAIGNS}
            busy={a.busy}
            onEdit={() => a.editCampaign(c.id)}
            onMove={(dir) => a.moveCampaign(c.id, dir)}
            onDuplicate={() => a.duplicateCampaign(c.id)}
            onRemove={() => a.removeCampaign(c.id)}
          />
        )}
      </div>
      <Issues issues={issues.campaignOwn.get(c.id)} />
      <NoteBelow target={targetOf.campaign(c.id)} />

      <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {(start || end) && <Field label="Dates">{dateRangeText(start, end)}</Field>}
        {(c.budget !== null || c.existing) && (
          <Field label="Budget">
            {c.budget !== null ? budgetText(c, plan.currency) : "Its current budget"}
            {worked && <span className="block text-xs text-zinc-500">{worked}</span>}
            {c.budgetNote && <span className="block text-xs text-zinc-500">{c.budgetNote}</span>}
          </Field>
        )}
        {c.subtype && <Field label="Subtype or goal">{c.subtype}</Field>}
        {c.bidding && <Field label="Bid strategy">{c.bidding}</Field>}
        {c.conversionGoals && <Field label="Conversion goals">{c.conversionGoals}</Field>}
        {c.finalUrl && (
          <Field label="Final URL">
            <MaybeLink text={c.finalUrl} />
          </Field>
        )}
        {c.locations && <Field label="Locations">{c.locations}</Field>}
        {c.offer && <Field label="Offer">{c.offer}</Field>}
        {c.notes && (
          <Field label="Notes" wide>
            {c.notes}
          </Field>
        )}
      </dl>

      {spec.negatives && c.negatives.length > 0 && (
        <div className="mt-5">
          <KeywordList title="Negative keywords (campaign)" keywords={c.negatives} issues={issues} copyLabel="Copy the campaign's negative keywords" />
        </div>
      )}
      {c.assets.length > 0 && <AssetsView assets={c.assets} issues={issues} />}

      <div className="mt-5 space-y-4">
        {c.groups.map((g, gi) => (
          <GroupSection key={g.id} campaign={c} group={g} index={gi} format={format} groupLabel={spec.groupLabel} issues={issues} actions={a} />
        ))}
      </div>
      {a.canEdit && (
        <button type="button" onClick={() => a.addGroup(c.id)} disabled={a.busy} className={`${secondaryButton} mt-4 print:hidden`}>
          <Plus size={15} aria-hidden /> {`Add ${spec.groupLabel.toLowerCase()}`}
        </button>
      )}
    </section>
  );
}

const ASSET_ORDER: AssetKind[] = ["sitelink", "callout", "snippet", "promotion", "other"];

function AssetsView({ assets, issues }: { assets: PlanAsset[]; issues: IssueIndex }) {
  // Callouts read as a row of chips, except while comments sit beside each.
  const notes = useContext(NotesContext);
  return (
    <div className="mt-5 space-y-4">
      {ASSET_ORDER.map((kind) => {
        const list = assets.filter((x) => x.kind === kind);
        if (list.length === 0) return null;
        const copy =
          kind === "callout" ? list.map((x) => x.text).filter(Boolean).join("\n") : kind === "sitelink" ? list.map((x) => x.text).filter(Boolean).join("\n") : "";
        return (
          <div key={kind}>
            <div className="flex items-center justify-between gap-2">
              <p className={subhead}>{`${ASSET_LABELS[kind]}s (${list.length})`}</p>
              {copy && <ListCopy text={copy} label={`Copy the ${ASSET_LABELS[kind].toLowerCase()}s`} />}
            </div>
            {kind === "callout" && !notes ? (
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {list.map((x) => (
                  <li key={x.id} id={`pl-${x.id}`} className="scroll-mt-24">
                    <span className="inline-flex rounded-md border border-zinc-200 px-2 py-0.5 text-sm text-zinc-800">{x.text}</span>
                    <Issues issues={issues.line.get(x.id)} />
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="mt-1.5 grid gap-2 sm:grid-cols-2">
                {list.map((x, i) => (
                  <NotedLine
                    key={x.id}
                    id={x.id}
                    label={`${ASSET_LABELS[kind].toLowerCase()} ${i + 1}`}
                    className="rounded-md border border-zinc-200 px-3 py-2 text-sm break-inside-avoid"
                    wide="sm:col-span-2"
                    head={
                      <div className="min-w-0 flex-1">
                        {x.text && <p className="font-medium text-zinc-900 wrap-anywhere">{kind === "snippet" ? `${x.text}:` : x.text}</p>}
                        {x.detail && (
                          <p className="whitespace-pre-wrap text-zinc-700 wrap-anywhere">
                            {kind === "snippet" ? x.detail.split(/\n/).map((v) => v.trim()).filter(Boolean).join(", ") : x.detail}
                          </p>
                        )}
                        {x.url && (
                          <p className="text-xs text-zinc-500 wrap-anywhere">
                            <MaybeLink text={x.url} />
                          </p>
                        )}
                      </div>
                    }
                  >
                    <Issues issues={issues.line.get(x.id)} />
                  </NotedLine>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

function KeywordList({ title, keywords, issues, copyLabel }: { title: string; keywords: Keyword[]; issues: IssueIndex; copyLabel: string }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className={subhead}>{`${title} (${keywords.length})`}</p>
        <ListCopy text={keywordsText(keywords)} label={copyLabel} />
      </div>
      <ul className="mt-1.5 grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
        {keywords.map((k) => (
          <NotedLine
            key={k.id}
            id={k.id}
            label={`keyword ${formatKeyword(k)}`}
            className="text-sm text-zinc-800"
            wide="sm:col-span-2"
            head={<span className="min-w-0 flex-1 font-mono text-[13px] wrap-anywhere">{formatKeyword(k)}</span>}
          >
            <Issues issues={issues.line.get(k.id)} />
          </NotedLine>
        ))}
      </ul>
    </div>
  );
}

function PlainList({ title, one, lines, copyLabel }: { title: string; one: string; lines: Line[]; copyLabel?: string }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className={subhead}>{`${title} (${lines.length})`}</p>
        {copyLabel && <ListCopy text={linesText(lines)} label={copyLabel} />}
      </div>
      <ol className="mt-1.5 list-decimal space-y-0.5 pl-6 text-sm text-zinc-800">
        {lines.map((l, i) => (
          <NotedLine key={l.id} id={l.id} label={`${one} ${i + 1}`} head={<span className="min-w-0 flex-1 wrap-anywhere"><MaybeLink text={l.text} /></span>} />
        ))}
      </ol>
    </div>
  );
}

// ---------- A group and its ads ----------

function GroupSection({
  campaign: c,
  group: g,
  index,
  format,
  groupLabel,
  issues,
  actions: a,
}: {
  campaign: PlanCampaign;
  group: PlanGroup;
  index: number;
  format: AdFormat;
  groupLabel: string;
  issues: IssueIndex;
  actions: PlanActions;
}) {
  const label = `${groupLabel} ${index + 1}: ${g.name || "untitled"}`;
  const isSearch = c.platform === "google" || c.platform === "microsoft";
  return (
    <div id={`pg-${g.id}`} className="scroll-mt-4 rounded-lg border border-zinc-200 p-4 print:rounded-none print:border-x-0 print:border-b-0 print:px-0">
      <div className="flex flex-wrap items-start gap-2 break-inside-avoid break-after-avoid">
        <div className="min-w-0 flex-1">
          <h4 className="text-base font-semibold text-zinc-900 wrap-anywhere">{label}</h4>
          <IssueCount issues={issues.allGroup.get(g.id) ?? []} />
        </div>
        <NoteControl target={targetOf.group(g.id)} label={label} />
        {a.canEdit && (
          <ItemActions
            what={label}
            index={index}
            total={c.groups.length}
            max={MAX_GROUPS}
            busy={a.busy}
            onEdit={() => a.editGroup(c.id, g.id)}
            onMove={(dir) => a.moveGroup(c.id, g.id, dir)}
            onDuplicate={() => a.duplicateGroup(c.id, g.id)}
            onRemove={() => a.removeGroup(c.id, g.id)}
          />
        )}
      </div>
      <Issues issues={issues.groupOwn.get(g.id)} />
      <NoteBelow target={targetOf.group(g.id)} />
      {(g.focus || g.audience || g.locations || g.notes) && (
        <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {g.focus && <Field label="Focus">{g.focus}</Field>}
          {g.audience && <Field label={c.platform === "google" && c.type === "pmax" ? "Audience signal" : "Audience"}>{g.audience}</Field>}
          {g.locations && <Field label="Locations">{g.locations}</Field>}
          {g.notes && (
            <Field label="Notes" wide>
              {g.notes}
            </Field>
          )}
        </dl>
      )}
      <div className="mt-4 space-y-4">
        {g.keywords.length > 0 && <KeywordList title="Keywords" keywords={g.keywords} issues={issues} copyLabel={`Copy the keywords of ${label}`} />}
        {g.negatives.length > 0 && <KeywordList title="Negative keywords" keywords={g.negatives} issues={issues} copyLabel={`Copy the negative keywords of ${label}`} />}
        {g.searchThemes.length > 0 && <PlainList title="Search themes" one="search theme" lines={g.searchThemes} copyLabel={`Copy the search themes of ${label}`} />}
        {g.images.length > 0 && <PlainList title="Images" one="image" lines={g.images} />}
        {g.picks && <PickedImages picks={g.picks} />}
        {g.videos.length > 0 && <PlainList title="Videos" one="video" lines={g.videos} />}
        {g.ads.map((ad, i) => (
          <AdView key={ad.id} ad={ad} index={i} format={format} campaign={c} search={isSearch} issues={issues} />
        ))}
        {g.ads.length === 0 && a.canEdit && (
          <button type="button" onClick={() => a.editGroup(c.id, g.id)} className="text-sm font-medium text-green-700 hover:underline print:hidden">
            {format.singleAd ? `Write the ${groupLabel.toLowerCase()}'s text` : "Write the ads"}
          </button>
        )}
      </div>
    </div>
  );
}

// The images picked for the group from the Media Library, with why each
// fits; each takes comments. On screen a carousel that scrolls sideways (the
// arrows move it a screenful at a time), in print a grid of 4 a row.
function PickedImages({ picks }: { picks: ImagePick[] }) {
  const client = useContext(ClientContext);
  const shown = usePickViews();
  const row = useRef<HTMLUListElement>(null);
  if (!picks.length) return null;
  const scroll = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.9, behavior: "smooth" });
  const arrow =
    "flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-600 shadow-sm hover:bg-zinc-50 hover:text-zinc-900";
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className={subhead}>{`From the Media Library (${picks.length})`}</p>
        {picks.length > 2 && (
          <div className="flex gap-1.5 print:hidden">
            <button type="button" onClick={() => scroll(-1)} className={arrow} aria-label="Previous images">
              <ChevronLeft size={16} aria-hidden />
            </button>
            <button type="button" onClick={() => scroll(1)} className={arrow} aria-label="Next images">
              <ChevronRight size={16} aria-hidden />
            </button>
          </div>
        )}
      </div>
      <ul
        ref={row}
        aria-label="Picked images"
        className="mt-2 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 print:grid print:grid-cols-4 print:overflow-visible print:pb-0"
      >
        {picks.map((p, i) => (
          <NotedLine
            key={p.id}
            id={p.id}
            label={`picked image ${i + 1}, ${p.name}`}
            className="w-44 shrink-0 snap-start break-inside-avoid sm:w-52 print:w-auto"
            wide="w-80! sm:w-96! print:w-auto!"
            head={
              <figure className="min-w-0 flex-1">
                <div className="max-w-56">
                  <PickThumb pick={p} sizes="(min-width: 640px) 224px, 45vw" eager />
                </div>
                <figcaption className="mt-1.5 text-xs">
                  <span className="block font-medium text-zinc-800 wrap-anywhere">{p.name}</span>
                  {p.why && <span className="block text-zinc-600 wrap-anywhere">{p.why}</span>}
                  {!client && p.ref.startsWith("g:") && <span className="block text-zinc-400 print:hidden">From Google Ads</span>}
                  {!client && p.ref.startsWith("m:") && <span className="block text-zinc-400 print:hidden">From Meta</span>}
                  {!client && pickGone(shown, p) && <span className="block text-amber-700 print:hidden">No longer in the Media Library</span>}
                </figcaption>
              </figure>
            }
          />
        ))}
      </ul>
    </div>
  );
}

function AdView({ ad, index, format, campaign, search, issues }: { ad: PlanAd; index: number; format: AdFormat; campaign: PlanCampaign; search: boolean; issues: IssueIndex }) {
  const name = format.singleAd ? format.adLabel : ad.name ? `Ad ${index + 1}: ${ad.name}` : `Ad ${index + 1}`;
  const url = ad.finalUrl || campaign.finalUrl;
  const shown = format.pathChars ? displayUrlText(url, ad.paths) : "";
  const at = (field: string) => issues.ad.get(`${ad.id}:${field}`);
  return (
    <div id={`pa-${ad.id}`} className="scroll-mt-4 rounded-lg bg-zinc-50 p-3 break-inside-avoid print:border print:border-zinc-200 print:bg-white">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-zinc-900">{name}</p>
        <NoteControl target={targetOf.ad(ad.id)} label={name} />
      </div>
      {(ad.finalUrl || shown) && (
        <p className="mt-0.5 text-xs text-zinc-500 wrap-anywhere">
          {ad.finalUrl && <MaybeLink text={ad.finalUrl} />}
          {shown && <span className="block">{`Shows as ${shown}`}</span>}
        </p>
      )}
      <Issues issues={[...(issues.ad.get(ad.id) ?? []), ...(at("finalUrl") ?? []), ...(at("paths") ?? []), ...(at("cta") ?? [])]} />
      <NoteBelow target={targetOf.ad(ad.id)} />
      <div className="mt-2 space-y-3">
        {format.fields.map((spec) => {
          const lines = ad.fields[spec.key] ?? [];
          const fieldIssues = at(spec.key);
          if (lines.length === 0 && !fieldIssues?.length) return null;
          return <FieldLines key={spec.key} spec={spec} lines={lines} search={search} issues={issues} fieldIssues={fieldIssues} />;
        })}
        {(ad.cta || ad.creative || ad.notes) && (
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {ad.cta && <Field label="Call to action">{ad.cta}</Field>}
            {ad.creative && (
              <Field label="Image or video">
                <MaybeLink text={ad.creative} />
              </Field>
            )}
            {ad.notes && (
              <Field label="Notes" wide>
                {ad.notes}
              </Field>
            )}
          </dl>
        )}
      </div>
    </div>
  );
}

function FieldLines({ spec, lines, search, issues, fieldIssues }: { spec: FieldSpec; lines: Line[]; search: boolean; issues: IssueIndex; fieldIssues: PlanIssue[] | undefined }) {
  const label = spec.max === 1 ? spec.one : spec.label;
  const counted = !useContext(ClientContext) && (search || spec.chars !== null || spec.recommended !== undefined);
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className={subhead}>{lines.length > 1 ? `${label} (${lines.length})` : label}</p>
        {lines.length > 1 && <ListCopy text={linesText(lines)} label={`Copy the ${spec.label.toLowerCase()}`} />}
      </div>
      <Issues issues={fieldIssues} />
      <ol className="mt-1 space-y-1">
        {lines.map((l, i) => (
          <NotedLine
            key={l.id}
            id={l.id}
            label={spec.max === 1 ? spec.one.toLowerCase() : `${spec.one.toLowerCase()} ${i + 1}`}
            className="text-sm"
            indent={lines.length > 1 ? "pl-7" : ""}
            head={
              <>
                {lines.length > 1 && <span className="w-5 shrink-0 pt-px text-right text-xs tabular-nums text-zinc-400">{i + 1}</span>}
                <span className="min-w-0 flex-1 whitespace-pre-wrap text-zinc-800 wrap-anywhere">{l.text}</span>
                {counted && (
                  <span className="print:hidden">
                    <CharCounter text={l.text} limit={spec.chars} recommended={spec.recommended} />
                  </span>
                )}
              </>
            }
          >
            <Issues issues={issues.line.get(l.id)} />
          </NotedLine>
        ))}
      </ol>
    </div>
  );
}

// ---------- History ----------

// What a step says in the plan's history.
function eventText(e: PlanEvent): string {
  const v = e.version ? ` ${e.version}` : "";
  switch (e.kind) {
    case "created":
      return "Created";
    case "sent":
      return `Sent version${v} to the client for review`;
    case "final":
      return `Sent version${v} as the final version`;
    case "client": {
      const who = `${e.actorName || "The client"} (client)`;
      return e.toStatus === "approved" ? `${who} approved version${v}` : `${who} asked for changes to version${v}`;
    }
    case "link":
      return "Review link";
    default:
      return e.fromStatus && e.toStatus ? `Moved from ${STATUS_LABELS[e.fromStatus]} to ${STATUS_LABELS[e.toStatus]}` : "Status changed";
  }
}

// Every step of the plan, newest first (on screen only).
export function PlanHistory({ rec, events }: { rec: PlanRecord; events: PlanEvent[] }) {
  const list = events.slice().reverse();
  return (
    <section className={`${card} print:hidden`}>
      <h3 className="text-base font-semibold text-zinc-900">History</h3>
      <p className="mt-1 text-xs text-zinc-500">{`Last edited ${formatWhen(rec.updatedAt)}${rec.updatedBy ? ` by ${rec.updatedBy}` : ""}.`}</p>
      {list.length > 0 && (
        <ol className="mt-3 space-y-2">
          {list.map((e) => {
            // A link's step says what changed in its note.
            const link = e.kind === "link" && e.note;
            return (
              <li key={e.id} className="text-sm">
                <p className="text-zinc-800">
                  {link ? e.note : eventText(e)}
                  <span className="text-zinc-500">{`, ${formatWhen(e.createdAt)}${e.kind !== "client" && e.actorEmail ? ` by ${e.actorEmail}` : ""}`}</span>
                </p>
                {e.note && !link && <p className="whitespace-pre-wrap text-xs text-zinc-500 wrap-anywhere">{e.note}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
