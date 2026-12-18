// A Search campaign's settings as a plan writes them in words (its bidding,
// its locations, the pins in an ad's notes), read into the values Google Ads
// takes, for the Google Ads Editor file (lib/campaign-plan-launch.ts). Pure.
// What can't be read for sure reads as null, so the file leaves it out and
// says so, rather than setting something the plan didn't mean.

// ---------- Bidding ----------

export const BID_STRATEGIES = [
  "Maximize clicks",
  "Maximize conversions",
  "Maximize conversion value",
  "Target CPA",
  "Target ROAS",
  "Target impression share",
  "Manual CPC",
] as const;
export type BidStrategy = (typeof BID_STRATEGIES)[number];

export type Bidding = {
  strategy: BidStrategy;
  // Maximize clicks' and Target impression share's maximum CPC.
  maxCpc: number | null;
  // Target CPA's amount; Target ROAS as a percent (400 is 400%).
  target: number | null;
};

// How a plan names each strategy. The longer names come first, so "maximize
// conversion value" isn't read as "maximize conversions".
const STRATEGY_WORDS: [RegExp, BidStrategy][] = [
  [/maximi[sz]e conversion value/, "Maximize conversion value"],
  [/maximi[sz]e conversions?\b/, "Maximize conversions"],
  [/maximi[sz]e clicks/, "Maximize clicks"],
  [/target cpa|tcpa\b/, "Target CPA"],
  [/target roas|troas\b/, "Target ROAS"],
  [/target impression share/, "Target impression share"],
  [/(?:manual|enhanced) cpc|\becpc\b/, "Manual CPC"],
];

const AMOUNT = String.raw`\$?\s?(\d{1,5}(?:\.\d{1,2})?)`;
const MAX_CPC_AFTER = new RegExp(String.raw`(?:max(?:imum)?\.?\s*cpc|cpc\s*(?:cap|limit)|bid\s*(?:cap|limit))(?:\s*bid\s*limit)?\s*(?:of|at|:)?\s*${AMOUNT}`);
const MAX_CPC_BEFORE = new RegExp(String.raw`${AMOUNT}\s*(?:max(?:imum)?\.?\s*cpc|cpc\s*(?:cap|limit))`);
const CPA_AMOUNT = new RegExp(String.raw`(?:target cpa|tcpa)\s*(?:of|at|:)?\s*${AMOUNT}`);
const ROAS_PERCENT = /(?:target roas|troas)\s*(?:of|at|:)?\s*(\d{1,5}(?:\.\d+)?)\s*%/;

// The strategy the campaign starts on: the first one the plan names ("Maximize
// clicks for 3 weeks, then Maximize conversions" starts on Maximize clicks),
// with the amounts written before the next strategy it names. Null: it names
// none.
export function readBidding(text: string): Bidding | null {
  const t = text.toLowerCase().replace(/\s+/g, " ");
  const found = STRATEGY_WORDS.map(([re, strategy]) => {
    const m = re.exec(t);
    return m ? { strategy, at: m.index, end: m.index + m[0].length } : null;
  })
    .filter((f) => f !== null)
    .sort((a, b) => a.at - b.at);
  if (!found.length) return null;
  const [first, next] = found;
  const own = t.slice(first.at, next ? next.at : undefined);
  const number = (m: RegExpExecArray | null) => (m ? Number(m[1]) : null);
  const capped = first.strategy === "Maximize clicks" || first.strategy === "Target impression share";
  return {
    strategy: first.strategy,
    maxCpc: capped ? number(MAX_CPC_AFTER.exec(own) ?? MAX_CPC_BEFORE.exec(own)) : null,
    target:
      first.strategy === "Target CPA" ? number(CPA_AMOUNT.exec(own)) : first.strategy === "Target ROAS" ? number(ROAS_PERCENT.exec(own)) : null,
  };
}

// ---------- Locations ----------

// Countries by the names a plan uses, with Google Ads' location ID for each
// (2000 and the country's ISO number).
const COUNTRIES: [string, number, string[]][] = [
  ["United States", 2840, ["us", "usa", "u.s.", "u.s.a.", "united states of america", "america"]],
  ["Canada", 2124, []],
  ["United Kingdom", 2826, ["uk", "u.k.", "great britain", "britain"]],
  ["Ireland", 2372, []],
  ["Australia", 2036, []],
  ["New Zealand", 2554, ["nz"]],
  ["Mexico", 2484, []],
  ["Brazil", 2076, []],
  ["Argentina", 2032, []],
  ["Chile", 2152, []],
  ["Colombia", 2170, []],
  ["Peru", 2604, []],
  ["Germany", 2276, []],
  ["France", 2250, []],
  ["Spain", 2724, []],
  ["Portugal", 2620, []],
  ["Italy", 2380, []],
  ["Netherlands", 2528, ["the netherlands", "holland"]],
  ["Belgium", 2056, []],
  ["Switzerland", 2756, []],
  ["Austria", 2040, []],
  ["Sweden", 2752, []],
  ["Norway", 2578, []],
  ["Denmark", 2208, []],
  ["Finland", 2246, []],
  ["Poland", 2616, []],
  ["Israel", 2376, []],
  ["United Arab Emirates", 2784, ["uae", "u.a.e."]],
  ["South Africa", 2710, []],
  ["India", 2356, []],
  ["Singapore", 2702, []],
  ["Japan", 2392, []],
  ["South Korea", 2410, ["korea"]],
  ["Philippines", 2608, ["the philippines"]],
  ["Hong Kong", 2344, []],
];
// The countries Create in Google Ads can target, by name, for a picker.
export const COUNTRY_NAMES: readonly string[] = COUNTRIES.map(([name]) => name);

const COUNTRY_BY_NAME = new Map<string, { name: string; id: number }>(
  COUNTRIES.flatMap(([name, id, aliases]) => [name.toLowerCase(), ...aliases].map((a) => [a, { name, id }] as const)),
);

export type Targeting = { countries: { name: string; id: number }[] };

// The countries a campaign targets, when its locations are only countries
// ("United States (presence only)", "US and Canada"). Null: none, or a place
// that isn't a country the list knows (a state, a city, a radius), which then
// has to be set by hand, as does presence or interest (the file has no column
// for it).
export function readTargeting(text: string): Targeting | null {
  const t = text.toLowerCase();
  const plain = t.replace(/\([^)]*\)/g, " ").replace(/\b(?:presence|people in|only|targeting|target|country|countries)\b|[:.]+$/g, " ");
  const parts = plain
    .split(/[,;\n/]|\band\b|&/)
    .map((p) => p.trim().replace(/^the\s+/, "").replace(/[\s.:]+$/, ""))
    .filter(Boolean);
  if (!parts.length) return null;
  const countries: { name: string; id: number }[] = [];
  for (const p of parts) {
    const c = COUNTRY_BY_NAME.get(p) ?? COUNTRY_BY_NAME.get(p.replace(/\./g, ""));
    if (!c) return null;
    if (!countries.some((x) => x.id === c.id)) countries.push(c);
  }
  return { countries };
}

// ---------- Pins ----------

export type Pins = { headlines: Map<number, number>; descriptions: Map<number, number> };

// Pins an ad's notes ask for: "Pin: headline 1 to position 1", "pin headline 2
// in position 1", "description 1 to position 2". Headline and description
// numbers count from 1, as the ad lists them.
export function readPins(notes: string): Pins {
  const pins: Pins = { headlines: new Map(), descriptions: new Map() };
  if (!/\bpin/i.test(notes)) return pins;
  const re = /\b(headline|description)\s*(\d{1,2})\s*(?:to|in|at|->|:)?\s*(?:position|pos\.?)\s*(\d)/gi;
  for (const m of notes.matchAll(re)) {
    const which = m[1].toLowerCase() === "headline" ? pins.headlines : pins.descriptions;
    const position = Number(m[3]);
    const max = which === pins.headlines ? 3 : 2;
    if (position >= 1 && position <= max) which.set(Number(m[2]), position);
  }
  return pins;
}
