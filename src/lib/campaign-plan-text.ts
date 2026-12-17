// How a campaign plan reads: dates, budgets, the text the copy buttons copy
// and the Export's rows. Pure; the plan page and its tests share it.
import { formatMoney } from "@/lib/google-ads-report";
import { PLATFORMS, adFormatOf, typeLabel } from "@/lib/campaign-plan-specs";
import {
  BUDGET_PERIOD_LABELS,
  campaignBudget,
  charCount,
  formatKeyword,
  type Keyword,
  type Line,
  type Plan,
  type PlanCampaign,
  type PlanStatus,
} from "@/lib/campaign-plans";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "Jul 20, 2026"
export function dayText(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

// "Jul 20 to Aug 10, 2026", "Dec 15, 2026 to Jan 15, 2027", "From Jul 20, 2026",
// "Until Aug 10, 2026", or "" without dates.
export function dateRangeText(start: string | null, end: string | null): string {
  if (start && end) {
    if (start.slice(0, 4) !== end.slice(0, 4)) return `${dayText(start)} to ${dayText(end)}`;
    const [, sm, sd] = start.split("-").map(Number);
    return start === end ? dayText(start) : `${MONTHS[sm - 1]} ${sd} to ${dayText(end)}`;
  }
  if (start) return `From ${dayText(start)}`;
  if (end) return `Until ${dayText(end)}`;
  return "";
}

// "$25 a day", "$750 a month", "$1,000 for the dates".
export function budgetText(c: Pick<PlanCampaign, "budget" | "budgetPeriod">, currency: string): string {
  return c.budget === null ? "" : `${formatMoney(c.budget, currency, "text")} ${BUDGET_PERIOD_LABELS[c.budgetPeriod]}`;
}

// What a budget comes to, beside it: "about $760 a month, $1,100 for the dates".
export function budgetWorkedOut(c: PlanCampaign, plan: Plan): string {
  const b = campaignBudget(c, plan);
  const parts: string[] = [];
  if (b.monthly !== null && c.budgetPeriod !== "monthly") parts.push(`about ${formatMoney(b.monthly, plan.currency, "text")} a month`);
  if (b.flight !== null && c.budgetPeriod !== "total") parts.push(`${formatMoney(b.flight, plan.currency, "text")} for ${b.days === 1 ? "its 1 day" : `its ${b.days} days`}`);
  return parts.join(", ");
}

// One line each, for pasting into an ads platform.
export function linesText(lines: Line[]): string {
  return lines.map((l) => l.text).join("\n");
}

// Google Ads' paste format: [exact], "phrase", broad.
export function keywordsText(keywords: Keyword[]): string {
  return keywords.map(formatKeyword).join("\n");
}

const MATCH_LABELS = { exact: "Exact", phrase: "Phrase", broad: "Broad" } as const;

// Every keyword and line of ad text, one row each, with its character count
// and the platform's limit: the Export. A keyword shows in Google Ads' paste
// format, but its count is the words' own, without the brackets or quotes.
export function planCsvRows(plan: Plan): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  const row = (c: PlanCampaign, group: string, ad: string, field: string, n: number | null, text: string, limit: number | null, counted = text) =>
    rows.push({
      Platform: PLATFORMS[c.platform].label,
      "Campaign type": typeLabel(c.platform, c.type),
      Campaign: c.name,
      Group: group,
      Ad: ad,
      Field: field,
      Number: n === null ? "" : String(n),
      Text: text,
      Characters: String(charCount(counted)),
      Limit: limit === null ? "" : String(limit),
    });
  const keyword = (c: PlanCampaign, group: string, kind: string, k: Keyword) =>
    row(c, group, "", `${kind} (${MATCH_LABELS[k.match]})`, null, formatKeyword(k), null, k.text);
  for (const c of plan.campaigns) {
    const format = adFormatOf(c.platform, c.type);
    for (const k of c.negatives) keyword(c, "", "Negative keyword", k);
    for (const g of c.groups) {
      for (const k of g.keywords) keyword(c, g.name, "Keyword", k);
      for (const k of g.negatives) keyword(c, g.name, "Negative keyword", k);
      g.searchThemes.forEach((t, i) => row(c, g.name, "", "Search theme", i + 1, t.text, null));
      g.ads.forEach((ad, ai) => {
        const adName = format.singleAd ? format.adLabel : ad.name || `Ad ${ai + 1}`;
        for (const spec of format.fields) {
          (ad.fields[spec.key] ?? []).forEach((l, i) => row(c, g.name, adName, spec.one, i + 1, l.text, spec.chars ?? spec.recommended ?? null));
        }
        if (format.pathChars) ad.paths.forEach((p, i) => p && row(c, g.name, adName, "Path", i + 1, p, format.pathChars));
        if (ad.cta) row(c, g.name, adName, "Call to action", null, ad.cta, format.ctaChars ?? null);
        const url = ad.finalUrl || c.finalUrl;
        if (url) row(c, g.name, adName, "Final URL", null, url, null);
      });
    }
  }
  return rows;
}

// The domain and paths a search ad shows: "hearthsidedoors.com/garage/doors".
export function displayUrlText(finalUrl: string, paths: [string, string]): string {
  let host = "";
  try {
    host = new URL(finalUrl).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
  return [host, ...paths.filter((p) => p.trim() !== "")].join("/");
}

// What a printed plan's PDF is called: the client's name first unless the
// title already has it.
export function planPrintTitle(client: string, title: string): string {
  if (!client || title.toLowerCase().includes(client.toLowerCase())) return title;
  return `${client}, ${title}`;
}

// What Save draft says once it has checked with the app. Every edit saves as
// it's made, so it names the last change, and what the client sees: nothing
// until the plan is sent, then the changes since once the next version is.
export function savedNote(o: {
  status: PlanStatus;
  // The plan's last change where the reader is ("Dec 15, 3:42 PM").
  lastChange: string;
  // The latest version sent, if any.
  sentVersion: number | null;
  // Changes since that version, null until it's loaded.
  edits: number | null;
  // The client approved it: the next send is the final version.
  final: boolean;
  // Claude is still writing parts of the plan.
  claudeWriting: boolean;
}): string {
  const head = `${o.status === "draft" ? "Draft saved" : "Saved"}${o.lastChange ? ` (last change ${o.lastChange})` : ""}.`;
  const next = o.final ? "the final version" : `version ${(o.sentVersion ?? 0) + 1}`;
  const rest =
    o.sentVersion === null
      ? "Every change saves as you make it, and nothing goes to the client until you send it."
      : o.edits
        ? `Every change saves as you make it. The client sees ${o.edits === 1 ? "the change" : `the ${o.edits} changes`} since version ${o.sentVersion} once you send ${next}.`
        : "Every change saves as you make it.";
  return `${head} ${rest}${o.claudeWriting ? " VizionIQ is still writing: each part saves as it finishes." : ""}`;
}

// "garage-door-plan.csv"
export function planFileName(title: string, ext: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "campaign-plan"}.${ext}`;
}
