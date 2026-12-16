// Ask AI chat: what a typed question is about, worked out in the browser with
// no AI (unit-tested). The dates it names ("in October", "Oct 27",
// "Oct 20 to 26", "last week", "the last 30 days", "Q3", "yesterday") and a
// metric it names ("sessions", "leads"). Nothing named: null, and the chat
// keeps the dates and metric it had. As on the dashboard's date picker, weeks
// start Sunday and a period that reaches today ends yesterday.
import { addDays, daysBetween, weekdayOf } from "@/lib/dates";
import {
  baselineFor,
  formatPeriod,
  MAX_PERIOD_DAYS,
  periodDays,
  type ExplainMetricId,
  type Period,
  type PeriodSuggestion,
} from "@/lib/explain";

// ---------- Dates ----------

const MONTH =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const MONTH_KEYS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fourteen: 14, thirty: 30, sixty: 60, ninety: 90,
};
const COUNT = `(\\d{1,3}|${Object.keys(NUMBER_WORDS).join("|")})`;
const YEAR = "(?:\\s*,?\\s*(?:of\\s+)?(\\d{4})\\b)?";

// "may" is the month only after words like these ("in May"), or with a day or year.
const MAY_BEFORE = /\b(?:in|of|during|for|since|from|to|through|thru|until|till|and|between|vs|versus|than|early|late|mid|last|this|whole|all)(?:\s+|-)$/;

type Spot = { at: number; end: number };
type Mention = Spot &
  (
    | { kind: "day"; y: number | null; m: number; d: number }
    | { kind: "month"; y: number | null; m: number }
    | { kind: "span"; period: Period; weekday?: boolean }
  );

function ymd(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function daysIn(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function monthEnd(y: number, m: number): string {
  return ymd(y, m, daysIn(y, m));
}
// The month `n` months after (y, m); m is 1-12.
function shiftMonth(y: number, m: number, n: number): { y: number; m: number } {
  const i = y * 12 + (m - 1) + n;
  return { y: Math.floor(i / 12), m: (i % 12) + 1 };
}
// `iso` moved by whole months, the day kept where the month has it.
function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = shiftMonth(y, m, n);
  return ymd(t.y, t.m, Math.min(d, daysIn(t.y, t.m)));
}
function yearOf(s: string | undefined): number | null {
  if (s == null) return null;
  return s.length === 2 ? 2000 + Number(s) : Number(s);
}
function monthOf(token: string): number {
  return MONTH_KEYS.indexOf(token.slice(0, 3)) + 1;
}
function countOf(s: string): number {
  return NUMBER_WORDS[s] ?? Number(s);
}

// Lowercase, one kind of dash and quote, no ordinals ("27th"), no "'s".
function normalize(q: string): string {
  return q
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2012-\u2015]/g, "-")
    .replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/g, "$1")
    .replace(/([a-z])'s\b/g, "$1")
    .replace(/\b(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\./g, "$1")
    .replace(/\s+/g, " ");
}

// The periods relative to today: yesterday, last week, the last 30 days, ...
function relative(today: string): { re: RegExp; period: (m: RegExpMatchArray) => Period | null }[] {
  const [y, mo] = today.split("-").map(Number);
  const yesterday = addDays(today, -1);
  const sunday = addDays(today, -weekdayOf(today));
  const qStart = Math.floor((mo - 1) / 3) * 3 + 1;
  const prevQ = shiftMonth(y, qStart, -3);
  const prevM = shiftMonth(y, mo, -1);
  return [
    { re: /\btoday\b/g, period: () => ({ start: today, end: today }) },
    { re: /\byesterday\b/g, period: () => ({ start: yesterday, end: yesterday }) },
    {
      re: new RegExp(`\\b(?:last|past|previous|prior)\\s+${COUNT}\\s+(days?|weeks?|months?)\\b`, "g"),
      period: (m) => {
        const n = countOf(m[1]);
        if (!(n > 0)) return null;
        const start = m[2].startsWith("month")
          ? addDays(addMonths(yesterday, -n), 1)
          : addDays(yesterday, -(n * (m[2].startsWith("week") ? 7 : 1) - 1));
        return { start, end: yesterday };
      },
    },
    { re: /\b(?:last|previous|prior)\s+week\b/g, period: () => ({ start: addDays(sunday, -7), end: addDays(sunday, -1) }) },
    { re: /\bpast\s+week\b/g, period: () => ({ start: addDays(yesterday, -6), end: yesterday }) },
    { re: /\bthis\s+week\b/g, period: () => ({ start: sunday, end: today }) },
    { re: /\b(?:last|previous|prior)\s+month\b/g, period: () => ({ start: ymd(prevM.y, prevM.m, 1), end: monthEnd(prevM.y, prevM.m) }) },
    { re: /\bpast\s+month\b/g, period: () => ({ start: addDays(yesterday, -29), end: yesterday }) },
    { re: /\bthis\s+month\b|\bmonth\s+to\s+date\b|\bmtd\b/g, period: () => ({ start: ymd(y, mo, 1), end: today }) },
    {
      re: /\b(?:last|previous|prior)\s+quarter\b/g,
      period: () => ({ start: ymd(prevQ.y, prevQ.m, 1), end: addDays(ymd(y, qStart, 1), -1) }),
    },
    { re: /\bthis\s+quarter\b|\bquarter\s+to\s+date\b|\bqtd\b/g, period: () => ({ start: ymd(y, qStart, 1), end: today }) },
    { re: /\b(?:last|previous|prior)\s+year\b/g, period: () => ({ start: ymd(y - 1, 1, 1), end: ymd(y - 1, 12, 31) }) },
    { re: /\bpast\s+year\b/g, period: () => ({ start: addDays(addMonths(yesterday, -12), 1), end: yesterday }) },
    { re: /\bthis\s+year\b|\byear\s+to\s+date\b|\bytd\b/g, period: () => ({ start: ymd(y, 1, 1), end: today }) },
    {
      // The last whole weekend before today.
      re: /\bweekend\b/g,
      period: () => {
        const sun = addDays(today, -(weekdayOf(today) || 7));
        return { start: addDays(sun, -1), end: sun };
      },
    },
  ];
}

// Every date-like phrase in the (normalized) question, in order, overlaps
// resolved in favour of the longer phrase.
function mentions(t: string, today: string): Mention[] {
  const out: Mention[] = [];
  const add = (re: RegExp, f: (m: RegExpMatchArray, spot: Spot) => Mention | null) => {
    for (const m of t.matchAll(re)) {
      const at = m.index ?? 0;
      const x = f(m, { at, end: at + m[0].length });
      if (x) out.push(x);
    }
  };
  // 2026-10-27
  add(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (m, s) => ({ ...s, kind: "day", y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }));
  // 10/27, 10/27/2026, 10/27/26 (not "1/3 of visits")
  add(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b(?!\s*of\b|\/)/g, (m, s) => ({
    ...s, kind: "day", y: yearOf(m[3]), m: Number(m[1]), d: Number(m[2]),
  }));
  // Oct 27, October 27 2025
  add(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})\\b${YEAR}(?!\\s*(?:%|:\\d))`, "g"), (m, s) => ({
    ...s, kind: "day", y: yearOf(m[3]), m: monthOf(m[1]), d: Number(m[2]),
  }));
  // 27 Oct, 27 of October
  add(new RegExp(`\\b(\\d{1,2})\\s+(?:of\\s+)?${MONTH}\\b${YEAR}`, "g"), (m, s) => ({
    ...s, kind: "day", y: yearOf(m[3]), m: monthOf(m[2]), d: Number(m[1]),
  }));
  // October, Oct 2025
  add(new RegExp(`\\b${MONTH}\\b${YEAR}`, "g"), (m, s) => {
    if (m[1] === "may" && m[2] == null && !MAY_BEFORE.test(t.slice(0, s.at))) return null;
    return { ...s, kind: "month", y: yearOf(m[2]), m: monthOf(m[1]) };
  });
  // Q3, Q3 2025, third quarter
  const quarter = (q: number, yr: string | undefined, s: Spot): Mention => {
    let y = yearOf(yr) ?? Number(today.slice(0, 4));
    if (yr == null && ymd(y, q * 3 - 2, 1) > today) y -= 1;
    return { ...s, kind: "span", period: { start: ymd(y, q * 3 - 2, 1), end: monthEnd(y, q * 3) } };
  };
  add(new RegExp(`\\bq([1-4])\\b${YEAR}`, "g"), (m, s) => quarter(Number(m[1]), m[2], s));
  add(new RegExp(`\\b(first|second|third|fourth)\\s+quarter\\b${YEAR}`, "g"), (m, s) =>
    quarter(["first", "second", "third", "fourth"].indexOf(m[1]) + 1, m[2], s)
  );
  // in 2025, since 2025 (a bare number could be a count). The mention starts
  // at the year, so "since" stays in front of it.
  add(/\b(in|during|for|since|of|from)\s(20\d{2})\b/g, (m, s) => {
    const y = Number(m[2]);
    return { at: s.at + m[1].length + 1, end: s.end, kind: "span", period: { start: ymd(y, 1, 1), end: ymd(y, 12, 31) } };
  });
  for (const r of relative(today)) {
    add(r.re, (m, s) => {
      const period = r.period(m);
      return period ? { ...s, kind: "span", period } : null;
    });
  }
  // Tuesday: the last one before today.
  add(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g, (m, s) => {
    const w = WEEKDAYS.indexOf(m[1]);
    let d = addDays(today, -1);
    while (weekdayOf(d) !== w) d = addDays(d, -1);
    return { ...s, kind: "span", period: { start: d, end: d }, weekday: true };
  });

  out.sort((a, b) => a.at - b.at || b.end - b.at - (a.end - a.at));
  const kept: Mention[] = [];
  for (const m of out) if (!kept.length || m.at >= kept[kept.length - 1].end) kept.push(m);
  // "Tuesday, Oct 27": the weekday only names the date after it.
  return kept.filter((m, i) => {
    const next = kept[i + 1];
    return !(m.kind === "span" && m.weekday && next?.kind === "day" && /^[\s,]*$/.test(t.slice(m.end, next.at)));
  });
}

// The latest such day on or before `cap` (with a year: that day).
function dayIso(y: number | null, m: number, d: number, cap: string): string | null {
  if (m < 1 || m > 12 || d < 1) return null;
  if (y != null) return d <= daysIn(y, m) ? ymd(y, m, d) : null;
  // Feb 29 looks back to the last leap year.
  for (let year = Number(cap.slice(0, 4)), i = 0; i < 8; i++, year--) {
    if (d > daysIn(year, m)) continue;
    const iso = ymd(year, m, d);
    if (iso <= cap) return iso;
  }
  return null;
}

// One mention as a period; without a year, the latest one starting by `cap`.
function spanOf(x: Mention, cap: string): Period | null {
  if (x.kind === "span") return x.period;
  if (x.kind === "day") {
    const d = dayIso(x.y, x.m, x.d, cap);
    return d ? { start: d, end: d } : null;
  }
  let y = x.y ?? Number(cap.slice(0, 4));
  if (x.y == null && ymd(y, x.m, 1) > cap) y -= 1;
  return { start: ymd(y, x.m, 1), end: monthEnd(y, x.m) };
}

const withYear = (x: Mention, y: number | null): Mention => (x.kind === "span" || y == null ? x : { ...x, y });

// "Oct 20 to Nov 3", "October to November", "Dec 28 to Jan 3".
function rangeOf(a: Mention, b: Mention, today: string): Period | null {
  const ya = a.kind === "span" ? null : a.y;
  const yb = b.kind === "span" ? null : b.y;
  let bb = b;
  if (yb == null && ya != null) {
    // "Dec 28, 2025 to Jan 3": the end is after the start.
    const start = spanOf(a, "9999-12-31");
    bb = withYear(b, ya);
    const end = spanOf(bb, "9999-12-31");
    if (start && end && end.end < start.start) bb = withYear(b, ya + 1);
  }
  const end = spanOf(bb, today);
  if (!end) return null;
  const start = spanOf(ya == null && yb != null ? withYear(a, yb) : a, end.end);
  if (!start || start.start > end.end) return null;
  // Without years, a "range" that needs most of a year is two dates, not a range.
  if (ya == null && yb == null && start.start.slice(0, 4) !== end.end.slice(0, 4) && daysBetween(start.start, end.end) > 120) {
    return null;
  }
  return { start: start.start, end: end.end };
}

const JOINER = /^\s*(?:-|to|through|thru|until|till|and)\s*$/;
// "Oct 20 to 26", "Oct 20-26, 2025": the second date is a day of the same month.
const SAME_MONTH_END = new RegExp(`^\\s*(-|to|through|thru|until|till|and)\\s*(\\d{1,2})\\b${YEAR}(?!\\s*(?:\\/|%|:|${MONTH}\\b))`);

// The dates a question asks about, or null when it names none. Clamped to
// what GA4 can answer: not after today (a period reaching today ends
// yesterday) and at most 400 days.
export function datesInQuestion(question: string, today: string): Period | null {
  const t = normalize(question);
  const ms = mentions(t, today);
  for (let i = 0; i < ms.length; i++) {
    const a = ms[i];
    const before = t.slice(0, a.at);
    const between = /\bbetween\s+$/.test(before);
    const comparing = /\bcompar\w*\s+(?:\S+\s+){0,3}$/.test(before);
    let p: Period | null = null;
    if (a.kind === "day" && !comparing) {
      const c = SAME_MONTH_END.exec(t.slice(a.end));
      if (c && (c[1] !== "and" || between) && Number(c[2]) > a.d) {
        p = rangeOf(withYear(a, a.y ?? yearOf(c[3])), { ...a, d: Number(c[2]), y: a.y ?? yearOf(c[3]) }, today);
      }
    }
    const b = ms[i + 1];
    if (!p && b && !comparing) {
      const gap = t.slice(a.end, b.at);
      if (JOINER.test(gap) && (!/\band\b/.test(gap) || between)) p = rangeOf(a, b, today);
    }
    p ??= spanOf(a, today);
    if (!p) continue;
    if (a.kind === "day" && /\bweek\s+of\s+(?:the\s+)?$/.test(before)) {
      const sunday = addDays(p.start, -weekdayOf(p.start));
      p = { start: sunday, end: addDays(sunday, 6) };
    }
    if (/\bsince\s+$/.test(before)) p = { start: p.start, end: today };
    return clampPeriod(p, today);
  }
  return null;
}

// Not after today (reaching today: ends yesterday), at most 400 days.
export function clampPeriod(p: Period, today: string): Period | null {
  if (p.start > today || p.start > p.end) return null;
  let end = p.end;
  if (end >= today) end = p.start >= today ? today : addDays(today, -1);
  let start = p.start;
  if (daysBetween(start, end) + 1 > MAX_PERIOD_DAYS) start = addDays(end, -(MAX_PERIOD_DAYS - 1));
  return { start, end };
}

// ---------- Metric ----------

const METRIC_WORDS: { re: RegExp; id: ExplainMetricId }[] = [
  { re: /\b(?:views?|pages?) per (?:session|visit)\b/g, id: "viewsPerSession" },
  { re: /\bengaged sessions?\b/g, id: "engagedSessions" },
  { re: /\bengagement rate\b/g, id: "engagementRate" },
  { re: /\bbounce rate\b|\bbounces\b/g, id: "bounceRate" },
  {
    re: /\b(?:avg|average) (?:session )?(?:duration|time)\b|\bsession (?:duration|length)\b|\btime on (?:the )?site\b/g,
    id: "avgDuration",
  },
  { re: /\bnew (?:users|visitors)\b/g, id: "newUsers" },
  { re: /\breturning (?:users|visitors)\b|\brepeat visitors\b/g, id: "returningUsers" },
  { re: /\btotal users\b|\b(?:users|visitors)\b/g, id: "totalUsers" },
  { re: /\bkey events?\b|\bconversions?\b(?! rate)/g, id: "keyEvents" },
  { re: /\bleads\b(?! to\b)|\bgenerate[ _]leads?\b|\blead (?:forms?|events?)\b|\bform (?:fills|submissions)\b/g, id: "generateLead" },
  { re: /\bevent count\b|\btotal events\b/g, id: "eventCount" },
  { re: /\bpurchase (?:conversion )?rate\b|\b(?:ecommerce|store) conversion rate\b/g, id: "purchaseRate" },
  { re: /\bpurchases\b|\borders\b/g, id: "purchases" },
  { re: /\b(?:add to )?cart rate\b/g, id: "addToCartRate" },
  { re: /\badd(?:s|ed)? to carts?\b(?! rate)|\badd to carts\b/g, id: "addToCarts" },
  { re: /\b(?:begin |began |started )?checkouts?\b/g, id: "checkouts" },
  { re: /\b(?:item|product) views\b|\bview item\b/g, id: "itemViews" },
  { re: /\bsessions\b|\bvisits\b/g, id: "sessions" },
  { re: /\bpage ?views\b|\bscreen ?views\b|\bviews\b/g, id: "views" },
];
// "real visitors", "bot visits": about who came, not how many.
const WHO_NOT_HOW_MANY = /\b(?:real|actual|human|genuine|fake|bot|spam)\s+$/;

// The metric a question names (the first one), or null.
export function metricInQuestion(question: string): ExplainMetricId | null {
  const t = normalize(question);
  const found: (Spot & { id: ExplainMetricId })[] = [];
  for (const { re, id } of METRIC_WORDS) {
    for (const m of t.matchAll(re)) {
      const at = m.index ?? 0;
      if ((id === "totalUsers" || id === "sessions") && WHO_NOT_HOW_MANY.test(t.slice(0, at))) continue;
      found.push({ at, end: at + m[0].length, id });
    }
  }
  found.sort((a, b) => a.at - b.at || b.end - b.at - (a.end - a.at));
  return found[0]?.id ?? null;
}

// ---------- Chat text ----------

// A suggested period as a question in the chat.
export function suggestionQuestion(s: PeriodSuggestion, today: string): string {
  const when = formatPeriod(s.period, today);
  switch (s.kind) {
    case "spike":
      return `What caused the spike on ${when}?`;
    case "drop":
      return `What caused the drop on ${when}?`;
    case "week":
      return `What caused the ${s.label.startsWith("Fall") ? "fall" : "rise"} from ${when}?`;
    default:
      return s.period.start === s.period.end ? `What changed on ${when}?` : `What changed from ${when}?`;
  }
}

// A saved explanation that has no typed question.
export function explainQuestion(p: Period, today: string): string {
  return p.start === p.end ? `What changed on ${formatPeriod(p, today)}?` : `What changed from ${formatPeriod(p, today)}?`;
}

// "Oct 1 to 31 vs the 31 days before", "Tue, Oct 27 vs a usual Tuesday".
export function comparedLine(p: Period, today: string): string {
  const when = formatPeriod(p, today);
  if (baselineFor(p).mode === "previous") return `${when} vs the ${periodDays(p)} days before`;
  if (p.start === p.end) return `${when} vs a usual ${WEEKDAY_NAMES[weekdayOf(p.start)]}`;
  return `${when} vs the same days of the 3 weeks before`;
}

export type AnswerBlock = { kind: "p"; text: string } | { kind: "list"; items: string[] };

// An answer's lines as paragraphs and lists ("- " lines).
export function answerBlocks(text: string): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const item = /^[-*]\s+(.*)$/.exec(line);
    const last = out[out.length - 1];
    if (!item) out.push({ kind: "p", text: line });
    else if (last?.kind === "list") last.items.push(item[1]);
    else out.push({ kind: "list", items: [item[1]] });
  }
  return out;
}
