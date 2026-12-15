"use client";

// The Flow tab: the plan as a tree, from the plan to its campaigns, their
// groups (ad groups, asset groups, ad sets) and ads, each with its budget,
// counts and checks. A click shows it in the plan.
import { IssueCount, PlatformChip } from "@/components/campaign-plans/ui";
import { PLATFORMS, adFormatOf, typeSpec } from "@/lib/campaign-plan-specs";
import { budgetSummary, planDates, type PlanAd, type PlanCampaign, type PlanGroup } from "@/lib/campaign-plans";
import type { IssueIndex, IssueWhere } from "@/lib/campaign-plan-checks";
import { budgetText, dateRangeText } from "@/lib/campaign-plan-text";
import { formatMoney } from "@/lib/google-ads-report";
import type { PlanRecord } from "@/lib/campaign-plan-store";

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const node =
  "inline-flex max-w-full flex-col items-start gap-1 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-left shadow-sm hover:border-green-400 hover:bg-green-50/40 focus-visible:border-green-500 focus-visible:outline-none";
// A branch: the line down the side and the short line into each item.
const branch = "ml-4 mt-3 space-y-3 border-l-2 border-zinc-200 pl-6";
const twig = "relative before:absolute before:-left-6 before:top-5 before:h-0.5 before:w-6 before:bg-zinc-200";

export function PlanFlow({ rec, issues, onGo }: { rec: PlanRecord; issues: IssueIndex; onGo: (where: IssueWhere) => void }) {
  const plan = rec.plan;
  const { start, end } = planDates(plan);
  const total = budgetSummary(plan).total;
  const meta = [
    dateRangeText(start, end),
    count(plan.campaigns.length, "campaign"),
    total.monthly !== null ? `about ${formatMoney(total.monthly, plan.currency, "text")} a month` : "",
  ].filter(Boolean);
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-6">
      <button type="button" onClick={() => onGo({})} className={`${node} border-zinc-300 bg-zinc-50`}>
        <span className="font-semibold text-zinc-900 wrap-anywhere">{rec.plan.title}</span>
        <span className="text-xs text-zinc-500">{meta.join(", ")}</span>
        <IssueCount issues={issues.plan} />
      </button>
      {plan.campaigns.length === 0 ? (
        <p className="mt-4 text-sm text-zinc-500">No campaigns yet.</p>
      ) : (
        <ul className={branch}>
          {plan.campaigns.map((c) => (
            <CampaignNode key={c.id} campaign={c} currency={plan.currency} issues={issues} onGo={onGo} />
          ))}
        </ul>
      )}
    </section>
  );
}

function CampaignNode({ campaign: c, currency, issues, onGo }: { campaign: PlanCampaign; currency: string; issues: IssueIndex; onGo: (where: IssueWhere) => void }) {
  const spec = typeSpec(c.platform, c.type);
  const budget = c.budget !== null ? budgetText(c, currency) : c.existing ? "Its current budget" : "No budget yet";
  return (
    <li className={twig}>
      <button type="button" onClick={() => onGo({ campaignId: c.id })} className={node}>
        <PlatformChip platform={c.platform} type={c.type} />
        <span className="font-medium text-zinc-900 wrap-anywhere">{c.name || `Untitled ${PLATFORMS[c.platform].campaignLabel.toLowerCase()}`}</span>
        <span className="text-xs text-zinc-500">{[budget, count(c.groups.length, spec.groupLabel.toLowerCase())].join(", ")}</span>
        <IssueCount issues={issues.allCampaign.get(c.id) ?? []} />
      </button>
      {c.groups.length > 0 && (
        <ul className={branch}>
          {c.groups.map((g, i) => (
            <GroupNode key={g.id} campaign={c} group={g} index={i} issues={issues} onGo={onGo} />
          ))}
        </ul>
      )}
    </li>
  );
}

function GroupNode({ campaign: c, group: g, index, issues, onGo }: { campaign: PlanCampaign; group: PlanGroup; index: number; issues: IssueIndex; onGo: (where: IssueWhere) => void }) {
  const spec = typeSpec(c.platform, c.type);
  const format = adFormatOf(c.platform, c.type);
  const parts = [
    g.keywords.length > 0 ? count(g.keywords.length, "keyword") : "",
    g.searchThemes.length > 0 ? count(g.searchThemes.length, "search theme") : "",
    g.images.length > 0 ? count(g.images.length, "image") : "",
    g.picks?.length ? count(g.picks.length, "picked image") : "",
    g.videos.length > 0 ? count(g.videos.length, "video") : "",
    format.singleAd ? (g.ads.length > 0 ? "text written" : "no text yet") : count(g.ads.length, "ad"),
  ].filter(Boolean);
  return (
    <li className={twig}>
      <button type="button" onClick={() => onGo({ campaignId: c.id, groupId: g.id })} className={node}>
        <span className="text-xs font-medium text-zinc-500">{`${spec.groupLabel} ${index + 1}`}</span>
        <span className="font-medium text-zinc-900 wrap-anywhere">{g.name || "Untitled"}</span>
        <span className="text-xs text-zinc-500">{parts.join(", ")}</span>
        <IssueCount issues={issues.allGroup.get(g.id) ?? []} />
      </button>
      {!format.singleAd && g.ads.length > 0 && (
        <ul className={branch}>
          {g.ads.map((ad, i) => (
            <li key={ad.id} className={twig}>
              <button type="button" onClick={() => onGo({ campaignId: c.id, groupId: g.id, adId: ad.id })} className={node}>
                <span className="text-xs font-medium text-zinc-500">{ad.name ? `Ad ${i + 1}: ${ad.name}` : `Ad ${i + 1}`}</span>
                {adPreview(ad) && <span className="max-w-xs truncate text-sm text-zinc-800">{adPreview(ad)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

// The ad's first headline (or primary text), to tell the ads apart.
function adPreview(ad: PlanAd): string {
  return ad.fields.headlines?.[0]?.text ?? ad.fields.primaryText?.[0]?.text ?? ad.fields.descriptions?.[0]?.text ?? "";
}
