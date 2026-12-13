"use client";

// The Checks tab: everything the checks found, by campaign and group, errors
// first, each with a link to it in the plan and (for analysts) its editor.
import { CircleAlert, CircleCheck, Pencil, TriangleAlert } from "lucide-react";
import { PlatformChip, smallButton } from "@/components/campaign-plans/ui";
import { PLATFORMS, typeSpec } from "@/lib/campaign-plan-specs";
import { issueCounts, type IssueWhere, type PlanIssue } from "@/lib/campaign-plan-checks";
import type { Plan } from "@/lib/campaign-plans";

const errorsFirst = (a: PlanIssue, b: PlanIssue) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1);

export function PlanChecks({
  plan,
  issues,
  canEdit,
  onGo,
  onEditDetails,
  onEditCampaign,
  onEditGroup,
}: {
  plan: Plan;
  issues: PlanIssue[];
  canEdit: boolean;
  onGo: (where: IssueWhere) => void;
  onEditDetails: () => void;
  onEditCampaign: (id: string) => void;
  onEditGroup: (campaignId: string, id: string) => void;
}) {
  const { errors, warnings } = issueCounts(issues);
  const planLevel = issues.filter((i) => !i.where.campaignId).sort(errorsFirst);
  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-6">
        {issues.length === 0 ? (
          <div className="flex items-start gap-3">
            <CircleCheck size={22} className="mt-0.5 shrink-0 text-green-600" aria-hidden />
            <div>
              <h2 className="text-base font-semibold text-zinc-900">No problems found</h2>
              <p className="mt-1 text-sm text-zinc-600">
                {plan.campaigns.length > 0
                  ? "Every campaign, keyword and ad is within the platforms' limits, and nothing is missing that the checks look for."
                  : "Add campaigns and their ads, and the checks will look them over as you go."}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3">
            {errors > 0 ? (
              <CircleAlert size={22} className="mt-0.5 shrink-0 text-rose-600" aria-hidden />
            ) : (
              <TriangleAlert size={22} className="mt-0.5 shrink-0 text-amber-600" aria-hidden />
            )}
            <div>
              <h2 className="text-base font-semibold text-zinc-900">
                {[errors > 0 ? `${errors} ${errors === 1 ? "error" : "errors"}` : "", warnings > 0 ? `${warnings} ${warnings === 1 ? "warning" : "warnings"}` : ""]
                  .filter(Boolean)
                  .join(" and ")}
              </h2>
              <p className="mt-1 text-sm text-zinc-600">
                {"Errors are what a platform would turn down, or settings that don't add up. Warnings are worth a look before the client sees the plan."}
              </p>
            </div>
          </div>
        )}
        <p className="mt-4 border-t border-zinc-100 pt-3 text-xs text-zinc-500">
          {
            "Limits are each platform's published specs. Google Ads and Microsoft Advertising turn down text over their limits; Meta and LinkedIn cut long text off with \"See more\", so their lengths are warnings."
          }
        </p>
      </section>

      {planLevel.length > 0 && (
        <IssueGroup title="The plan" onEdit={canEdit ? onEditDetails : null}>
          {planLevel.map((i, n) => (
            <IssueRow key={n} issue={i} onGo={onGo} />
          ))}
        </IssueGroup>
      )}

      {plan.campaigns.map((c) => {
        const mine = issues.filter((i) => i.where.campaignId === c.id);
        if (mine.length === 0) return null;
        const own = mine.filter((i) => !i.where.groupId).sort(errorsFirst);
        const spec = typeSpec(c.platform, c.type);
        return (
          <IssueGroup
            key={c.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <PlatformChip platform={c.platform} type={c.type} />
                <span className="wrap-anywhere">{c.name || `Untitled ${PLATFORMS[c.platform].campaignLabel.toLowerCase()}`}</span>
              </span>
            }
            onEdit={canEdit ? () => onEditCampaign(c.id) : null}
          >
            {own.map((i, n) => (
              <IssueRow key={n} issue={i} onGo={onGo} />
            ))}
            {c.groups.map((g, gi) => {
              const list = mine.filter((i) => i.where.groupId === g.id).sort(errorsFirst);
              if (list.length === 0) return null;
              return (
                <div key={g.id} className="mt-3 border-t border-zinc-100 pt-3">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-zinc-800 wrap-anywhere">{`${spec.groupLabel} ${gi + 1}: ${g.name || "untitled"}`}</p>
                    {canEdit && (
                      <button type="button" onClick={() => onEditGroup(c.id, g.id)} className={smallButton}>
                        <Pencil size={13} aria-hidden /> Edit
                      </button>
                    )}
                  </div>
                  {list.map((i, n) => (
                    <IssueRow key={n} issue={i} onGo={onGo} />
                  ))}
                </div>
              );
            })}
          </IssueGroup>
        );
      })}
    </div>
  );
}

function IssueGroup({ title, onEdit, children }: { title: React.ReactNode; onEdit: (() => void) | null; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
      <div className="mb-2 flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-base font-semibold text-zinc-900">{title}</h3>
        {onEdit && (
          <button type="button" onClick={onEdit} className={smallButton}>
            <Pencil size={13} aria-hidden /> Edit
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

function IssueRow({ issue, onGo }: { issue: PlanIssue; onGo: (where: IssueWhere) => void }) {
  const error = issue.level === "error";
  const Icon = error ? CircleAlert : TriangleAlert;
  return (
    <div className="flex items-start gap-2 py-1 text-sm">
      <Icon size={15} className={`mt-0.5 shrink-0 ${error ? "text-rose-600" : "text-amber-600"}`} aria-label={error ? "Error" : "Warning"} />
      <p className="min-w-0 flex-1 text-zinc-700">
        <span className="font-medium text-zinc-900 wrap-anywhere">{issue.label}:</span> {issue.text}
      </p>
      <button type="button" onClick={() => onGo(issue.where)} className="shrink-0 text-xs font-medium text-green-700 hover:underline">
        Show
      </button>
    </div>
  );
}
