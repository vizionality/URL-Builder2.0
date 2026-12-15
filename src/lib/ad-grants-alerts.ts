// Ad Grants alerts for the Anomalies tab and the daily email (which lists
// each one once): an Ad Grants account's click-through rate and conversions
// against the program's rules, the structure rules that fail, and the hand
// checklist's rules that are due. Pure, unit-tested (test/ad-grants-alerts.test.ts).
// Each id stays the same while the problem lasts: the account, what's wrong
// and the month, check or due date it's about.
import { MANUAL_RULES, type CtrStatus, type ChecklistItem, type GrantCheck } from "@/lib/ad-grants";
import type { StructureCheck } from "@/lib/ad-grants-structure";
import type { Anomaly, AnomalyKind, AnomalySeverity } from "@/lib/anomalies";

// A conversion-free month under way warns once this many days have counted.
export const NONE_YET_DAYS = 14;

export type GrantAlertInput = {
  customerId: string;
  label: string;
  // The Ad Grants Health page for the account.
  path: string;
  today: string;
  // The account's last complete synced day.
  dataEnd: string | null;
  check: GrantCheck | null;
  structure: { checks: StructureCheck[]; readOn: string } | null;
  checklist: ChecklistItem[] | null;
};

const CTR: Partial<Record<CtrStatus, { severity: AnomalySeverity; title: string; month: 0 | 1 }>> = {
  at_risk: { severity: "warning", title: "Ad Grants click-through rate under 5% this month", month: 0 },
  under_last_month: { severity: "critical", title: "Ad Grants click-through rate ended last month under 5%", month: 1 },
  two_months: { severity: "critical", title: "Ad Grants click-through rate under 5% two months in a row", month: 1 },
};

const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(2)}%`);

export function grantAnomalies(o: GrantAlertInput): Anomaly[] {
  const out: Anomaly[] = [];
  const base = (kind: AnomalyKind, key: string, severity: AnomalySeverity, startedOn: string, lastSeenOn: string) => ({
    id: `${kind}:${o.customerId}:${key}`,
    kind,
    source: "google_ads" as const,
    platform: "google_ads" as const,
    severity,
    status: "active" as const,
    account: o.label,
    startedOn,
    lastSeenOn,
    link: { kind: "path" as const, path: o.path, label: "Open Ad Grants Health" },
    ackable: true,
    acknowledgedAt: null,
    acknowledgedBy: null,
  });

  if (o.check && o.dataEnd) {
    const [cur, last] = o.check.months;
    const c = CTR[o.check.ctrStatus];
    const m = c ? o.check.months[c.month] : undefined;
    if (c && m) {
      out.push({
        ...base("grants_ctr", `${o.check.ctrStatus}.${m.month}`, c.severity, m.from ?? `${m.month}-01`, o.dataEnd),
        title: c.title,
        detail:
          o.check.ctrStatus === "at_risk"
            ? "Google asks for 5% across the account each month. Pause or improve the keywords with a low rate before the month ends."
            : o.check.ctrStatus === "two_months"
              ? "Google can deactivate the account now. Fix the low click-through keywords, then ask Google to reactivate it if it was."
              : "Another month under 5% and Google can deactivate the account until it's fixed.",
        subject: "Click-through rate",
        figure: pct(m.ctr),
        figureNote: "minimum 5%",
      });
    }
    const status = o.check.conversionStatus;
    const none = status === "none_last_month" ? last : status === "none_yet" && cur && cur.daysCounted >= NONE_YET_DAYS ? cur : undefined;
    if (none) {
      const lastMonth = status === "none_last_month";
      out.push({
        ...base("grants_conversions", `${status}.${none.month}`, lastMonth ? "critical" : "warning", none.from ?? `${none.month}-01`, o.dataEnd),
        title: lastMonth ? "Ad Grants account recorded no conversions last month" : "Ad Grants account has no conversions yet this month",
        detail: "Google asks for at least 1 conversion a month. Check that conversion tracking works.",
        subject: "Conversions",
        figure: "0",
        figureNote: lastMonth ? "last month" : `in ${none.daysCounted} days`,
      });
    }
  }

  for (const c of o.structure?.checks ?? []) {
    if (c.ok || c.kind !== "rule") continue;
    out.push({
      ...base("grants_structure", c.id, "warning", o.structure!.readOn, o.structure!.readOn),
      title: `Ad Grants rule not met: ${c.title.charAt(0).toLowerCase()}${c.title.slice(1)}`,
      detail: c.summary,
      subject: "Account structure",
      figure: null,
      figureNote: null,
    });
  }

  for (const item of o.checklist ?? []) {
    if (!item.due) continue;
    const rule = MANUAL_RULES.find((r) => r.id === item.rule)!;
    out.push({
      ...base("grants_checklist", `${item.rule}.${item.dueOn}`, "info", item.dueOn, o.today),
      title: item.doneOn ? `Ad Grants check due: ${rule.title}` : `Ad Grants check to confirm: ${rule.title}`,
      detail: `${rule.text} Tick it on Ad Grants Health once it's checked (${rule.every}).`,
      subject: "Checklist",
      figure: null,
      figureNote: null,
    });
  }
  return out;
}
