import { describe, expect, it } from "vitest";
import { grantAnomalies, NONE_YET_DAYS, type GrantAlertInput } from "@/lib/ad-grants-alerts";
import { checklistDue, grantCheck, type GrantRow } from "@/lib/ad-grants";
import { isAckableId } from "@/lib/anomalies";
import { addDays } from "@/lib/dates";
import type { StructureCheck } from "@/lib/ad-grants-structure";

function days(start: string, end: string, impressions: number, clicks: number, conversions = 1): GrantRow[] {
  const rows: GrantRow[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    rows.push({ date: d, channel_type: "SEARCH", impressions, clicks, conversions, cost_micros: "1000000" });
  }
  return rows;
}

const today = "2026-12-20";
const dataEnd = "2026-12-19";
const input = (o: Partial<GrantAlertInput>): GrantAlertInput => ({
  customerId: "1234567890",
  label: "Conservation Allies",
  path: "/ad-grants?account=1234567890",
  today,
  dataEnd,
  check: null,
  structure: null,
  checklist: null,
  ...o,
});
const check = (rows: GrantRow[]) => grantCheck(rows, { today, dataStart: "2026-09-01", dataEnd, count: 3 });

describe("grantAnomalies", () => {
  it("says nothing for a healthy account", () => {
    const rows = days("2026-10-01", dataEnd, 100, 8);
    expect(grantAnomalies(input({ check: check(rows), checklist: checklistDue([], today).map((i) => ({ ...i, due: false })) }))).toEqual([]);
  });

  it("warns while this month runs under 5%, then critical once a month ends under it", () => {
    const atRisk = grantAnomalies(input({ check: check([...days("2026-10-01", "2026-11-30", 100, 8), ...days("2026-12-01", dataEnd, 100, 2)]) }));
    expect(atRisk).toHaveLength(1);
    expect(atRisk[0]).toMatchObject({ kind: "grants_ctr", severity: "warning", id: "grants_ctr:1234567890:at_risk.2026-12", figure: "2.00%" });
    const lastMonth = grantAnomalies(input({ check: check([...days("2026-10-01", "2026-10-31", 100, 8), ...days("2026-11-01", dataEnd, 100, 2)]) }));
    expect(lastMonth[0]).toMatchObject({ severity: "critical", id: "grants_ctr:1234567890:under_last_month.2026-11" });
  });

  it("flags a month without conversions, and this month only after a while", () => {
    const none = grantAnomalies(input({ check: check([...days("2026-10-01", "2026-10-31", 100, 8), ...days("2026-11-01", dataEnd, 100, 8, 0)]) }));
    expect(none.map((a) => a.id)).toEqual(["grants_conversions:1234567890:none_last_month.2026-11"]);
    const early = "2026-12-05";
    const short = grantCheck(days("2026-11-01", early, 100, 8, 0).map((r) => (r.date < "2026-12-01" ? { ...r, conversions: 1 } : r)), {
      today: addDays(early, 1),
      dataStart: "2026-11-01",
      dataEnd: early,
      count: 3,
    });
    expect(short.conversionStatus).toBe("none_yet");
    expect(grantAnomalies(input({ check: short, dataEnd: early }))).toEqual([]);
    expect(NONE_YET_DAYS).toBeGreaterThan(5);
  });

  it("lists failing structure rules, not advice", () => {
    const checks: StructureCheck[] = [
      { id: "quality", title: "No keywords with a Quality Score of 1 or 2", kind: "rule", ok: false, summary: "3 keywords", items: [], more: 0 },
      { id: "ads", title: "2 or more ads in each ad group", kind: "advice", ok: false, summary: "", items: [], more: 0 },
      { id: "locations", title: "Location targeting set", kind: "rule", ok: true, summary: "", items: [], more: 0 },
    ];
    const out = grantAnomalies(input({ structure: { checks, readOn: "2026-12-19" } }));
    expect(out.map((a) => a.id)).toEqual(["grants_structure:1234567890:quality"]);
    expect(out[0].title).toBe("Ad Grants rule not met: no keywords with a Quality Score of 1 or 2");
  });

  it("reminds about checklist rules that are due, with ids people can acknowledge", () => {
    const list = checklistDue([{ rule: "survey", doneOn: "2026-06-01", doneBy: "x" }, { rule: "active", doneOn: "2026-11-01", doneBy: null }], today);
    const survey = list.find((i) => i.rule === "survey")!;
    expect(survey).toMatchObject({ due: false, dueOn: "2027-06-01" });
    const out = grantAnomalies(input({ checklist: list }));
    expect(out.map((a) => a.id)).toEqual([
      "grants_checklist:1234567890:active.2026-12-01",
      "grants_checklist:1234567890:website.2026-12-20",
      "grants_checklist:1234567890:conversions.2026-12-20",
    ]);
    expect(out[1].title).toBe("Ad Grants check to confirm: Website rules");
    for (const a of out) expect(isAckableId(a.id)).toBe(true);
  });
});
