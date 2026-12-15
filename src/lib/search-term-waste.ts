// The Search Terms page: Google Ads search terms summed per campaign, the ones
// that look like wasted spend, word patterns that keep wasting money, and the
// negative keywords people add from the page (Pause). Pure, no IO,
// unit-tested. Cost stays in micros until it's shown.
import { PAUSABLE_CHANNELS, cleanKeyword, formatCustomerId, keywordProblem, type NegativeMatch } from "@/lib/google-ads-core";
import { channelLabel, formatMoney } from "@/lib/google-ads-report";

// ---------- Sums ----------

// A google_ads_search_terms row as read (bigint and numeric columns may arrive
// as strings).
export type StoredTermRow = {
  customer_id: string;
  date: string;
  campaign_id: string;
  campaign_name: string | null;
  channel_type: string | null;
  ad_group_id: string;
  search_term: string;
  match_type: string | null;
  term_status: string | null;
  cost_micros: number | string | null;
  impressions: number | string | null;
  clicks: number | string | null;
  conversions: number | string | null;
  conversions_value: number | string | null;
};

export type TermBase = { costMicros: number; impressions: number; clicks: number; conversions: number; value: number };

const EMPTY: TermBase = { costMicros: 0, impressions: 0, clicks: 0, conversions: 0, value: 0 };

export type WasteFlag = "no_conversions" | "high_cost";

// A search term in one campaign, summed over the range.
export type Term = TermBase & {
  // "<customer ID>|<campaign ID>|<term>"
  key: string;
  customerId: string;
  campaignId: string;
  campaignName: string;
  channelType: string | null;
  term: string;
  // Google's match types of the keywords that matched it (EXACT, BROAD, ...).
  matchTypes: string[];
  // Already a negative keyword in Google Ads, as of the last sync.
  excluded: boolean;
  // Also one of the campaign's keywords.
  added: boolean;
  flag: WasteFlag | null;
  // What a conversion usually costs where the term ran (micros), the yardstick
  // for the flag: the campaign's, or the account's when the campaign has few.
  benchmarkMicros: number | null;
  benchmarkFrom: "campaign" | "account" | null;
};

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function addInto(acc: TermBase, b: TermBase): void {
  acc.costMicros += b.costMicros;
  acc.impressions += b.impressions;
  acc.clicks += b.clicks;
  acc.conversions += b.conversions;
  acc.value += b.value;
}

export function sumBase(list: TermBase[]): TermBase {
  const acc = { ...EMPTY };
  for (const b of list) addInto(acc, b);
  return acc;
}

const MATCH_ORDER = ["EXACT", "NEAR_EXACT", "PHRASE", "NEAR_PHRASE", "BROAD", "AI_MAX", "PERFORMANCE_MAX"];
const MATCH_LABELS: Record<string, string> = {
  EXACT: "Exact",
  NEAR_EXACT: "Exact (close variant)",
  PHRASE: "Phrase",
  NEAR_PHRASE: "Phrase (close variant)",
  BROAD: "Broad",
  AI_MAX: "AI Max",
  PERFORMANCE_MAX: "Performance Max",
};

// segments.search_term_match_type as a label; null when unknown.
export function matchTypeLabel(type: string): string | null {
  if (!type || type === "UNKNOWN" || type === "UNSPECIFIED") return null;
  return MATCH_LABELS[type] ?? type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, " ");
}

const rank = (t: string) => (MATCH_ORDER.includes(t) ? MATCH_ORDER.indexOf(t) : MATCH_ORDER.length);

// Sums the daily rows per account, campaign and term. Name, type and status
// are Google's values when the latest day was synced, so the current ones.
export function sumTerms(rows: StoredTermRow[]): Term[] {
  const out = new Map<string, { term: Term; latest: string; types: Set<string> }>();
  for (const r of rows) {
    const term = cleanKeyword(r.search_term ?? "");
    if (!term) continue;
    const date = String(r.date).slice(0, 10);
    const key = `${r.customer_id}|${r.campaign_id}|${term}`;
    const status = r.term_status ?? "";
    let acc = out.get(key);
    if (!acc) {
      acc = {
        term: {
          key,
          customerId: r.customer_id,
          campaignId: r.campaign_id,
          campaignName: r.campaign_name || r.campaign_id,
          channelType: r.channel_type,
          term,
          matchTypes: [],
          excluded: false,
          added: false,
          flag: null,
          benchmarkMicros: null,
          benchmarkFrom: null,
          ...EMPTY,
        },
        latest: "",
        types: new Set(),
      };
      out.set(key, acc);
    }
    const t = acc.term;
    addInto(t, {
      costMicros: num(r.cost_micros),
      impressions: num(r.impressions),
      clicks: num(r.clicks),
      conversions: num(r.conversions),
      value: num(r.conversions_value),
    });
    if (r.match_type && matchTypeLabel(r.match_type)) acc.types.add(r.match_type);
    if (date > acc.latest) {
      acc.latest = date;
      t.campaignName = r.campaign_name || r.campaign_id;
      t.channelType = r.channel_type;
      t.excluded = false;
      t.added = false;
    }
    // A term can run in several ad groups: any of them on the latest day counts.
    if (date === acc.latest) {
      t.excluded ||= status === "EXCLUDED" || status === "ADDED_EXCLUDED";
      t.added ||= status === "ADDED" || status === "ADDED_EXCLUDED";
    }
  }
  return [...out.values()].map(({ term, types }) => ({
    ...term,
    matchTypes: [...types].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)),
  }));
}

// ---------- Waste ----------

// A campaign's own cost per conversion is the yardstick once it has this many
// conversions in the range; below that, its account's.
export const MIN_CAMPAIGN_CONVERSIONS = 5;
// Fewer clicks than this is too little to judge.
export const MIN_CLICKS = 3;
export const HIGH_COST_FACTOR = 2;
// Conversions below this count as none (data-driven attribution credits fractions).
export const NO_CONVERSION = 0.01;

export function costPerConversion(b: TermBase): number | null {
  return b.conversions >= NO_CONVERSION ? b.costMicros / b.conversions : null;
}

// no_conversions: spent at least what a conversion usually costs, with no
// conversion. high_cost: converted at 2x the usual cost or more, and spent at
// least twice the usual cost of one.
export function wasteFlag(t: TermBase, benchmarkMicros: number | null): WasteFlag | null {
  if (benchmarkMicros === null || !(benchmarkMicros > 0) || t.clicks < MIN_CLICKS) return null;
  if (t.conversions < NO_CONVERSION) return t.costMicros >= benchmarkMicros ? "no_conversions" : null;
  return t.costMicros / t.conversions >= HIGH_COST_FACTOR * benchmarkMicros && t.costMicros >= HIGH_COST_FACTOR * benchmarkMicros
    ? "high_cost"
    : null;
}

// Flags each term against its campaign's cost per conversion (5+ conversions
// in the range), else its account's. An account with no conversions gets no
// flags: there's nothing to compare with (conversion tracking may be off).
export function flagTerms(terms: Term[]): Term[] {
  const campaigns = new Map<string, TermBase>();
  const accounts = new Map<string, TermBase>();
  const into = (m: Map<string, TermBase>, k: string, t: TermBase) => {
    let acc = m.get(k);
    if (!acc) {
      acc = { ...EMPTY };
      m.set(k, acc);
    }
    addInto(acc, t);
  };
  for (const t of terms) {
    into(campaigns, `${t.customerId}|${t.campaignId}`, t);
    into(accounts, t.customerId, t);
  }
  return terms.map((t) => {
    const c = campaigns.get(`${t.customerId}|${t.campaignId}`)!;
    const fromCampaign = c.conversions >= MIN_CAMPAIGN_CONVERSIONS ? costPerConversion(c) : null;
    const benchmarkMicros = fromCampaign ?? costPerConversion(accounts.get(t.customerId)!);
    return {
      ...t,
      benchmarkMicros,
      benchmarkFrom: fromCampaign !== null ? "campaign" : benchmarkMicros !== null ? "account" : null,
      flag: wasteFlag(t, benchmarkMicros),
    };
  });
}

const money = (micros: number, currency: string | null) => formatMoney(micros / 1_000_000, currency);

// Why a term is flagged, in words.
export function flagReason(t: Term, currency: string | null): string | null {
  if (!t.flag || t.benchmarkMicros === null) return null;
  const where = t.benchmarkFrom === "campaign" ? "this campaign" : "this account";
  const usual = money(t.benchmarkMicros, currency);
  if (t.flag === "no_conversions") {
    return `No conversions from ${money(t.costMicros, currency)} and ${t.clicks.toLocaleString("en-US")} clicks. A conversion costs about ${usual} in ${where}.`;
  }
  const cpa = t.costMicros / t.conversions;
  return `${money(cpa, currency)} per conversion, ${(cpa / t.benchmarkMicros).toFixed(1)}x the ${usual} usual in ${where}.`;
}

// ---------- Negative keywords added from the page ----------

export type Negative = {
  id: string;
  customerId: string;
  campaignId: string;
  campaignName: string | null;
  keyword: string;
  matchType: NegativeMatch;
  source: "term" | "pattern";
  // active: added from the page (Undo removes it); existing: it was already
  // in Google Ads, so the page added nothing.
  status: "active" | "existing";
  addedBy: string | null;
  addedAt: string;
};

// Whether a phrase appears in a term as whole words, in order ("free" is in
// "free crm" but not in "freedom crm"), the way a negative keyword matches.
export function containsPhrase(term: string, phrase: string): boolean {
  const p = cleanKeyword(phrase);
  return p !== "" && ` ${cleanKeyword(term)} `.includes(` ${p} `);
}

export type NegativeIndex = Map<string, Negative[]>;

// Negatives by "<customer ID>|<campaign ID>".
export function negativeIndex(list: Negative[]): NegativeIndex {
  const out: NegativeIndex = new Map();
  for (const n of list) {
    const k = `${n.customerId}|${n.campaignId}`;
    out.set(k, [...(out.get(k) ?? []), n]);
  }
  return out;
}

// The page's negative that blocks a term in its campaign: an exact one for
// the term itself first, else a phrase one inside it.
export function negativeFor(t: Pick<Term, "customerId" | "campaignId" | "term">, index: NegativeIndex): Negative | null {
  const list = index.get(`${t.customerId}|${t.campaignId}`) ?? [];
  return (
    list.find((n) => n.matchType === "EXACT" && n.keyword === t.term) ??
    list.find((n) => n.matchType === "PHRASE" && containsPhrase(t.term, n.keyword)) ??
    null
  );
}

export type TermState =
  // Paused from the page; Undo removes the negative (or the pattern's).
  | { kind: "paused"; negative: Negative }
  // Already a negative keyword in Google Ads.
  | { kind: "excluded" }
  | { kind: "review" }
  | { kind: "active" };

export function termState(t: Term, index: NegativeIndex): TermState {
  const n = negativeFor(t, index);
  if (n?.status === "active") return { kind: "paused", negative: n };
  if (n || t.excluded) return { kind: "excluded" };
  return t.flag ? { kind: "review" } : { kind: "active" };
}

// Why Pause isn't offered for a keyword in a campaign, or null when it is.
export function pauseBlocker(channelType: string | null, keyword: string): string | null {
  if (channelType === "PERFORMANCE_MAX") {
    return "Performance Max takes negative keywords in Google Ads itself. Copy it and add it there.";
  }
  if (!channelType || !PAUSABLE_CHANNELS.has(channelType)) {
    return "Only Search and Shopping campaigns can be paused from here. Copy it and add it in Google Ads.";
  }
  return keywordProblem(keyword);
}

// The forms Google Ads takes when pasted: [exact] and "phrase".
export const exactNegative = (keyword: string) => `[${cleanKeyword(keyword)}]`;
export const phraseNegative = (keyword: string) => `"${cleanKeyword(keyword)}"`;

// ---------- Summary ----------

export type TermsSummary = {
  total: TermBase;
  // Terms that got no conversions.
  noConversion: TermBase;
  // Flagged and still running (not paused or excluded).
  review: { terms: number; costMicros: number };
  // Negatives the page added that are in place.
  paused: number;
  // Any conversion in the range (else nothing can be flagged).
  hasConversions: boolean;
};

export function summarize(terms: Term[], negatives: Negative[]): TermsSummary {
  const index = negativeIndex(negatives);
  const total = sumBase(terms);
  const review = terms.filter((t) => termState(t, index).kind === "review");
  return {
    total,
    noConversion: sumBase(terms.filter((t) => t.conversions < NO_CONVERSION)),
    review: { terms: review.length, costMicros: review.reduce((n, t) => n + t.costMicros, 0) },
    paused: negatives.filter((n) => n.status === "active").length,
    hasConversions: total.conversions >= NO_CONVERSION,
  };
}

// At most `max` terms go to the page, the most spend first, plus every
// flagged or paused one beyond that; `hidden` counts the rest.
export const MAX_TERMS_SHOWN = 3000;

export function termsToShow(terms: Term[], negatives: Negative[], max = MAX_TERMS_SHOWN): { terms: Term[]; hidden: number } {
  const index = negativeIndex(negatives);
  const sorted = [...terms].sort((a, b) => b.costMicros - a.costMicros || a.key.localeCompare(b.key));
  const shown = sorted.filter((t, i) => i < max || t.flag !== null || negativeFor(t, index) !== null);
  return { terms: shown, hidden: terms.length - shown.length };
}

// ---------- Patterns ----------

// Words that say nothing on their own ("near", "me", "the"): never a
// one-word pattern, and two-word patterns can't include them.
const FILLER = new Set(
  (
    "a an the and or of for to in on at by with from near nearby me my i you your is are be it its this that these those " +
    "best top vs new can do does what how who where when which why s area around local"
  ).split(" ")
);

// Searches that rarely buy anything: one such term is enough to flag.
export const LOW_INTENT = new Set(
  (
    "free,jobs,job,career,careers,salary,salaries,hiring,internship,diy,how to,what is,meaning,definition,pdf," +
    "template,templates,login,log in,reddit,youtube,wiki,wikipedia,course,courses,training,certification,sample,samples," +
    "example,examples,torrent"
  ).split(",")
);

export const PATTERN_LIMIT = 50;
// A pattern above this share of all search term spend may be a core word.
export const CAUTION_SHARE = 0.25;

export type PatternCampaign = {
  customerId: string;
  campaignId: string;
  campaignName: string;
  channelType: string | null;
  costMicros: number;
};

export type Pattern = TermBase & {
  text: string;
  words: number;
  flag: WasteFlag;
  // Distinct search terms with it.
  terms: number;
  // The terms with the most spend.
  examples: string[];
  // Where it spent, most first.
  campaigns: PatternCampaign[];
  // Of all search term spend in view.
  share: number;
  lowIntent: boolean;
  // Terms with conversions that a phrase negative would also block.
  convertingTerms: number;
  // Cost per conversion of all terms in view (micros).
  benchmarkMicros: number;
};

// The one- and two-word patterns in a term that could become negatives.
export function patternsIn(term: string): string[] {
  const words = cleanKeyword(term).split(" ").filter(Boolean);
  const out = new Set<string>();
  for (const w of words) if (w.length >= 2 && !FILLER.has(w) && !keywordProblem(w)) out.add(w);
  for (let i = 0; i + 1 < words.length; i++) {
    const g = `${words[i]} ${words[i + 1]}`;
    const filler = FILLER.has(words[i]) || FILLER.has(words[i + 1]);
    if ((!filler || LOW_INTENT.has(g)) && !keywordProblem(g)) out.add(g);
  }
  return [...out];
}

function patternFlag(b: TermBase, terms: number, lowIntent: boolean, benchmarkMicros: number): WasteFlag | null {
  if (b.clicks < MIN_CLICKS) return null;
  if (b.conversions < NO_CONVERSION) {
    if (terms >= 2 && b.costMicros >= benchmarkMicros) return "no_conversions";
    return lowIntent && b.costMicros >= benchmarkMicros / 2 ? "no_conversions" : null;
  }
  return terms >= 2 &&
    b.costMicros / b.conversions >= HIGH_COST_FACTOR * benchmarkMicros &&
    b.costMicros >= HIGH_COST_FACTOR * benchmarkMicros
    ? "high_cost"
    : null;
}

// Words and word pairs that keep wasting money across several search terms
// (or once, for words like "free" or "jobs"), against the cost per conversion
// of everything in view. A pair whose terms all have a flagged word in them
// adds nothing and is dropped; when both cover exactly the same terms, the
// pair stays (it blocks less), unless the word is a low-intent one. Other
// patterns found in exactly the same terms as a low-intent one ("install"
// next to "how to") are dropped too: they may be words customers use.
export function findPatterns(terms: Term[], limit = PATTERN_LIMIT): Pattern[] {
  const total = sumBase(terms);
  const benchmarkMicros = costPerConversion(total);
  if (benchmarkMicros === null) return [];

  type Acc = TermBase & { text: string; termCost: Map<string, number>; converting: Set<string>; campaigns: Map<string, PatternCampaign> };
  const grams = new Map<string, Acc>();
  for (const t of terms) {
    for (const text of patternsIn(t.term)) {
      let a = grams.get(text);
      if (!a) {
        a = { text, ...EMPTY, termCost: new Map(), converting: new Set(), campaigns: new Map() };
        grams.set(text, a);
      }
      addInto(a, t);
      a.termCost.set(t.term, (a.termCost.get(t.term) ?? 0) + t.costMicros);
      if (t.conversions >= NO_CONVERSION) a.converting.add(t.term);
      const ck = `${t.customerId}|${t.campaignId}`;
      const c = a.campaigns.get(ck);
      if (c) c.costMicros += t.costMicros;
      else
        a.campaigns.set(ck, {
          customerId: t.customerId,
          campaignId: t.campaignId,
          campaignName: t.campaignName,
          channelType: t.channelType,
          costMicros: t.costMicros,
        });
    }
  }

  const flagged = new Map<string, Acc & { flag: WasteFlag }>();
  for (const a of grams.values()) {
    const flag = patternFlag(a, a.termCost.size, LOW_INTENT.has(a.text), benchmarkMicros);
    if (flag) flagged.set(a.text, { ...a, flag });
  }

  const drop = new Set<string>();
  for (const pair of flagged.values()) {
    const words = pair.text.split(" ");
    if (words.length !== 2) continue;
    for (const w of words) {
      const word = flagged.get(w);
      // A pair's terms always contain each of its words.
      if (!word) continue;
      if (pair.termCost.size < word.termCost.size) drop.add(pair.text);
      else drop.add(LOW_INTENT.has(word.text) ? pair.text : word.text);
    }
  }
  const sameTerms = new Map<string, string[]>();
  for (const a of flagged.values()) {
    if (drop.has(a.text)) continue;
    const key = [...a.termCost.keys()].sort().join("\n");
    sameTerms.set(key, [...(sameTerms.get(key) ?? []), a.text]);
  }
  for (const texts of sameTerms.values()) {
    if (texts.some((t) => LOW_INTENT.has(t))) for (const t of texts) if (!LOW_INTENT.has(t)) drop.add(t);
  }

  return [...flagged.values()]
    .filter((a) => !drop.has(a.text))
    .sort((a, b) => b.costMicros - a.costMicros || a.text.localeCompare(b.text))
    .slice(0, limit)
    .map((a) => ({
      text: a.text,
      words: a.text.split(" ").length,
      flag: a.flag,
      costMicros: a.costMicros,
      impressions: a.impressions,
      clicks: a.clicks,
      conversions: a.conversions,
      value: a.value,
      terms: a.termCost.size,
      examples: [...a.termCost]
        .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
        .slice(0, 3)
        .map(([term]) => term),
      campaigns: [...a.campaigns.values()].sort((x, y) => y.costMicros - x.costMicros || x.campaignName.localeCompare(y.campaignName)),
      share: total.costMicros > 0 ? a.costMicros / total.costMicros : 0,
      lowIntent: LOW_INTENT.has(a.text),
      convertingTerms: a.converting.size,
      benchmarkMicros,
    }));
}

export function patternReason(p: Pattern, currency: string | null): string {
  const usual = money(p.benchmarkMicros, currency);
  const across = p.terms === 1 ? "1 search term" : `${p.terms.toLocaleString("en-US")} search terms`;
  if (p.flag === "no_conversions") return `No conversions from ${money(p.costMicros, currency)} across ${across}. A conversion costs about ${usual} overall.`;
  const cpa = p.costMicros / p.conversions;
  return `${money(cpa, currency)} per conversion across ${across}, ${(cpa / p.benchmarkMicros).toFixed(1)}x the ${usual} usual.`;
}

// The page's phrase negatives for a pattern, in any campaign.
export function patternNegatives(p: Pick<Pattern, "text">, negatives: Negative[]): Negative[] {
  return negatives.filter((n) => n.matchType === "PHRASE" && n.keyword === p.text);
}

// The campaigns Pause would add a pattern to: where it spent, that take
// negatives from the page and don't have it yet.
export function pausableCampaigns(p: Pick<Pattern, "text" | "campaigns">, negatives: Negative[]): PatternCampaign[] {
  const have = new Set(patternNegatives(p, negatives).map((n) => `${n.customerId}|${n.campaignId}`));
  return p.campaigns.filter((c) => !pauseBlocker(c.channelType, p.text) && !have.has(`${c.customerId}|${c.campaignId}`));
}

// ---------- The terms table ----------

export type TermView = "review" | "all" | "paused";
export type TermFilter = {
  view: TermView;
  query: string;
  // "<customer ID>|<campaign ID>", or "" for all.
  campaign: string;
  // A channel type, or "" for all.
  channel: string;
};

export function filterTerms(terms: Term[], negatives: Negative[], f: TermFilter): Term[] {
  const index = negativeIndex(negatives);
  const q = cleanKeyword(f.query);
  return terms.filter((t) => {
    if (q && !t.term.includes(q)) return false;
    if (f.campaign && `${t.customerId}|${t.campaignId}` !== f.campaign) return false;
    if (f.channel && (t.channelType ?? "") !== f.channel) return false;
    if (f.view === "all") return true;
    const kind = termState(t, index).kind;
    return f.view === "review" ? kind === "review" : kind === "paused" || kind === "excluded";
  });
}

export type TermSortKey = "term" | "clicks" | "cost" | "conversions" | "cpa";

// Terms sorted by a column. Cost per conversion without conversions goes
// last either way. Ties go by spend, then term.
export function sortTerms(terms: Term[], key: TermSortKey, dir: "asc" | "desc"): Term[] {
  const sign = dir === "asc" ? 1 : -1;
  const tie = (a: Term, b: Term) => b.costMicros - a.costMicros || a.term.localeCompare(b.term) || a.key.localeCompare(b.key);
  if (key === "term") return [...terms].sort((a, b) => sign * a.term.localeCompare(b.term) || tie(a, b));
  const value = (t: Term) =>
    key === "clicks" ? t.clicks : key === "cost" ? t.costMicros : key === "conversions" ? t.conversions : costPerConversion(t);
  return [...terms].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) return x === y ? tie(a, b) : x === null ? 1 : -1;
    return sign * (x - y) || tie(a, b);
  });
}

const STATE_LABELS: Record<TermState["kind"], string> = {
  paused: "Paused",
  excluded: "Excluded",
  review: "To review",
  active: "Active",
};

// CSV rows for the terms table: plain numbers, cost in currency units.
export function termCsvRows(
  terms: Term[],
  negatives: Negative[],
  accountName: (customerId: string) => string,
  currency: string | null
): Record<string, string>[] {
  const index = negativeIndex(negatives);
  const fixed = (v: number | null) => (v === null ? "" : v.toFixed(2));
  return terms.map((t) => {
    const cpa = costPerConversion(t);
    return {
      "Search term": t.term,
      Campaign: t.campaignName,
      "Campaign ID": t.campaignId,
      Account: accountName(t.customerId),
      "Account ID": formatCustomerId(t.customerId),
      Type: channelLabel(t.channelType),
      "Match types": t.matchTypes.map(matchTypeLabel).filter(Boolean).join("; "),
      Currency: currency ?? "",
      Cost: fixed(t.costMicros / 1_000_000),
      Impressions: String(t.impressions),
      Clicks: String(t.clicks),
      Conversions: fixed(t.conversions),
      "Cost per conversion": fixed(cpa === null ? null : cpa / 1_000_000),
      "Conversion value": fixed(t.value),
      Status: STATE_LABELS[termState(t, index).kind],
      "Why flagged": flagReason(t, currency) ?? "",
    };
  });
}
