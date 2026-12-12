import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { atLeast } from "@/lib/roles";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { addDaysIso, isIsoDate } from "@/lib/google-ads-core";
import {
  AdsSetupError,
  TERMS_MIGRATION,
  TERMS_RETENTION_DAYS,
  TermsTooLargeError,
  hasTermsColumns,
  linkedAccounts,
  liveNegatives,
  searchTermRows,
  toNegative,
} from "@/lib/google-ads-store";
import { pickScope, scopeCoverage } from "@/lib/google-ads-report";
import { findPatterns, flagTerms, sumTerms, summarize, termsToShow } from "@/lib/search-term-waste";

// Search terms are kept 120 days; a year is plenty.
const MAX_RANGE_DAYS = 366;

// The Campaigns page: a client's Google Ads search terms in a range, read from
// the synced table only (never a Google Ads request), with the ones that look
// like wasted spend, the word patterns behind them and the negative keywords
// added from the page. One account, or every linked account in one currency.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const p = req.nextUrl.searchParams;
  const startDate = p.get("startDate") ?? "";
  const endDate = p.get("endDate") ?? "";
  if (!isIsoDate(startDate) || !isIsoDate(endDate) || startDate > endDate) {
    return NextResponse.json({ error: "Invalid date range." }, { status: 400 });
  }
  if ((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 >= MAX_RANGE_DAYS) {
    return NextResponse.json({ error: "Pick a range of up to a year." }, { status: 400 });
  }
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });

  try {
    const linked = await linkedAccounts(me.id, client.id);
    const isAdmin = atLeast(me.role, "admin");
    const accounts = linked.map((a) => ({
      customerId: a.customer_id,
      name: a.name,
      currencyCode: a.currency_code,
      timeZone: a.time_zone,
      status: a.status,
      // No search terms synced yet.
      pending: !a.terms_backfilled_at,
      lastSyncedAt: a.terms_synced_at ?? null,
      termsProblem: Boolean(a.terms_error),
      // Google's error text, for admins only.
      detail: isAdmin ? (a.terms_error ?? null) : null,
    }));
    if (!accounts.length) return NextResponse.json({ state: "no_accounts", accounts });
    if (!hasTermsColumns(linked[0])) return NextResponse.json({ state: "setup", accounts: [], migration: TERMS_MIGRATION });

    const scope = pickScope(accounts, { account: p.get("account"), currency: p.get("currency") });
    const synced = linked.filter((a) => scope.customerIds.includes(a.customer_id) && a.terms_backfilled_at);
    if (!synced.length) return NextResponse.json({ state: "waiting", accounts, scope });

    const coverage = scopeCoverage(
      synced.map((a) => ({ timeZone: a.time_zone, backfilledAt: a.terms_backfilled_at ?? null, lastSyncedAt: a.terms_synced_at ?? null }))
    );
    // Days before the first sync's 90 days, or older than the 120 days kept, are empty.
    const kept = addDaysIso(new Date().toISOString().slice(0, 10), -TERMS_RETENTION_DAYS);
    const dataStart = coverage.dataStart && coverage.dataStart > kept ? coverage.dataStart : kept;
    const [rows, negativeRows] = await Promise.all([
      searchTermRows(
        me.id,
        synced.map((a) => a.customer_id),
        startDate > dataStart ? startDate : dataStart,
        endDate
      ),
      liveNegatives(me.id, scope.customerIds),
    ]);
    const negatives = negativeRows.map(toNegative);
    const terms = flagTerms(sumTerms(rows));
    const shown = termsToShow(terms, negatives);
    return NextResponse.json({
      state: "ok",
      accounts,
      scope,
      startDate,
      endDate,
      dataStart,
      updatedAt: coverage.updatedAt,
      summary: summarize(terms, negatives),
      patterns: findPatterns(terms),
      terms: shown.terms,
      hidden: shown.hidden,
      negatives,
      canPause: atLeast(me.role, "analyst"),
    });
  } catch (e) {
    if (e instanceof AdsSetupError) return NextResponse.json({ state: "setup", accounts: [], migration: e.migration });
    if (e instanceof TermsTooLargeError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
