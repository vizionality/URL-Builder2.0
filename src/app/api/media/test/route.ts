import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { atLeast } from "@/lib/roles";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { addDaysIso, isIsoDate } from "@/lib/google-ads-core";
import {
  AdsSetupError,
  IMAGES_MIGRATION,
  IMAGES_RETENTION_DAYS,
  ImagesTooLargeError,
  hasImageColumns,
  imageDailyFor,
  imagesByIds,
  linkedAccounts,
} from "@/lib/google-ads-store";
import { adsDataStart } from "@/lib/google-ads-report";
import { googleStatus, imageRole } from "@/lib/media-library";
import { adRows, parseTestItems, type GoogleArm, type SessionDay, type TestGa4State, type UploadArm } from "@/lib/impact-test";
import { MEDIA_MIGRATION, MediaSetupError, getUploads, viewUrls, type MediaAssetRow } from "@/lib/media-store";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { batchRunReports, detectKeyMetric, ga4FailureMessage } from "@/lib/ga4-api";
import { pageFilterExpr, parsePageFilters } from "@/lib/ga4-filters";
import { applyBotFilter } from "@/lib/bot-filter";

export const maxDuration = 60;

// Image results are kept 120 days; a year is plenty.
const MAX_RANGE_DAYS = 366;

// An Impact Test's daily results: 2 to 6 Google Ads images (from the nightly
// sync, never live from Google Ads) or uploads (GA4 sessions from links tagged
// with their utm_content, with the client's bot filter). The browser runs the
// comparison (lib/impact-test.ts), so changing the placement is instant. Any
// team member with access to the client.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const p = req.nextUrl.searchParams;
  const items = parseTestItems(p.get("items"));
  if ("error" in items) return NextResponse.json({ error: items.error }, { status: 400 });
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
  const base = { state: "ok" as const, startDate, endDate, canEdit: atLeast(me.role, "analyst") };

  try {
    if (items.kind === "google") {
      const google = await googleArms(me.id, client.id, items.keys, startDate, endDate);
      if ("migration" in google) return NextResponse.json({ state: "setup", migration: google.migration });
      return NextResponse.json({ ...base, kind: "google", dataStart: google.dataStart, arms: google.arms });
    }
    const uploads = await uploadArms(me.id, client.id, client.slug, items.keys, startDate, endDate, req.signal);
    return NextResponse.json({ ...base, kind: "upload", ga4: uploads.ga4, arms: uploads.arms });
  } catch (e) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    if (e instanceof AdsSetupError) return NextResponse.json({ state: "setup", migration: e.migration });
    if (e instanceof MediaSetupError) return NextResponse.json({ state: "setup", migration: MEDIA_MIGRATION });
    if (e instanceof ImagesTooLargeError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

async function googleArms(
  ownerId: string,
  clientId: string,
  keys: string[],
  startDate: string,
  endDate: string
): Promise<{ migration: string } | { arms: GoogleArm[]; dataStart: string | null }> {
  const linked = await linkedAccounts(ownerId, clientId);
  if (linked.length && !hasImageColumns(linked[0])) return { migration: IMAGES_MIGRATION };
  const accounts = new Map(linked.map((a) => [a.customer_id, a]));
  const ids = keys.map((key) => {
    const [, customerId, assetId] = key.split(":");
    return { key, customerId, assetId };
  });
  // Only images in the client's own linked accounts.
  const allowed = ids.filter((i) => accounts.has(i.customerId));
  const kept = addDaysIso(new Date().toISOString().slice(0, 10), -IMAGES_RETENTION_DAYS);
  const [catalog, daily] = await Promise.all([
    imagesByIds(ownerId, allowed),
    imageDailyFor(ownerId, allowed, startDate > kept ? startDate : kept, endDate),
  ]);

  // The first day every account involved has image results for.
  let dataStart: string | null = allowed.length ? kept : null;
  for (const customerId of new Set(allowed.map((i) => i.customerId))) {
    const a = accounts.get(customerId)!;
    const from = adsDataStart(a.time_zone, a.images_backfilled_at ?? null);
    if (from && dataStart && from > dataStart) dataStart = from;
  }

  const arms = ids.map((i): GoogleArm => {
    const a = accounts.get(i.customerId);
    const c = catalog.find((r) => r.customer_id === i.customerId && r.asset_id === i.assetId);
    const own = a ? daily.filter((r) => r.customer_id === i.customerId && r.asset_id === i.assetId) : [];
    return {
      key: i.key,
      found: Boolean(a && (c || own.length)),
      name: c?.name || `Image ${i.assetId}`,
      url: c?.url ?? null,
      width: c?.width ?? null,
      height: c?.height ?? null,
      status: googleStatus(c?.approval_status ?? null, c?.review_status ?? null),
      role: imageRole(own.map((r) => r.field_type)),
      account: a ? { customerId: a.customer_id, name: a.name, currencyCode: a.currency_code } : null,
      rows: adRows(own),
    };
  });
  return { arms, dataStart };
}

async function uploadArms(
  ownerId: string,
  clientId: string,
  slug: string,
  keys: string[],
  startDate: string,
  endDate: string,
  signal: AbortSignal
): Promise<{ arms: UploadArm[]; ga4: TestGa4State }> {
  const rows = await getUploads(
    ownerId,
    clientId,
    keys.map((k) => k.slice(2))
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const urls = await viewUrls(rows.map((r) => r.thumb_path ?? r.storage_path));
  const { ga4, days } = rows.length ? await uploadDays(ownerId, slug, rows, startDate, endDate, signal) : { ga4: { state: "ok" } as TestGa4State, days: new Map() };
  const arms = keys.map((key): UploadArm => {
    const r = byId.get(key.slice(2));
    if (!r) {
      return { key, found: false, name: "Deleted upload", thumbUrl: null, width: null, height: null, status: null, channel: null, campaign: null, utmContent: null, days: [] };
    }
    return {
      key,
      found: true,
      name: r.name,
      thumbUrl: urls.get(r.thumb_path ?? r.storage_path) ?? null,
      width: r.width,
      height: r.height,
      status: r.status,
      channel: r.channel,
      campaign: r.campaign,
      utmContent: r.utm_content,
      days: days.get(r.utm_content.toLowerCase()) ?? [],
    };
  });
  return { arms, ga4 };
}

// Daily GA4 sessions, engaged sessions and key events from links tagged with
// each upload's utm_content (matched ignoring case), with the bot filter.
async function uploadDays(
  ownerId: string,
  slug: string,
  rows: MediaAssetRow[],
  startDate: string,
  endDate: string,
  signal: AbortSignal
): Promise<{ ga4: TestGa4State; days: Map<string, SessionDay[]> }> {
  const none = new Map<string, SessionDay[]>();
  const conn = await getGa4Connection(ownerId, slug).catch(() => null);
  if (!conn?.refresh_token) return { ga4: { state: "not_connected" }, days: none };
  if (!conn.property_id) return { ga4: { state: "no_property" }, days: none };
  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch {
    return { ga4: { state: "error", message: "Google auth expired. Reconnect Google Analytics." }, days: none };
  }
  const filters = parsePageFilters(new URLSearchParams());
  await applyBotFilter(filters, ownerId, slug);
  try {
    const keyMetric = await detectKeyMetric(conn.property_id, token, signal);
    const values = [...new Set(rows.map((r) => r.utm_content.toLowerCase()))];
    const [report] = await batchRunReports(
      conn.property_id,
      token,
      [
        {
          dateRanges: [{ startDate, endDate }],
          dimensions: [{ name: "date" }, { name: "sessionManualAdContent" }],
          metrics: [{ name: "sessions" }, { name: "engagedSessions" }, { name: keyMetric }],
          limit: 100000,
          ...pageFilterExpr(filters, [{ filter: { fieldName: "sessionManualAdContent", inListFilter: { values, caseSensitive: false } } }]),
        },
      ],
      signal
    );
    // GA4 dates are YYYYMMDD; the same utm_content in other cases adds up.
    const byKey = new Map<string, Map<string, SessionDay>>();
    for (const row of report ?? []) {
      const raw = row.dimensionValues?.[0]?.value ?? "";
      if (!/^\d{8}$/.test(raw)) continue;
      const date = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
      const key = (row.dimensionValues?.[1]?.value ?? "").toLowerCase();
      const n = (i: number) => Number(row.metricValues?.[i]?.value ?? 0) || 0;
      const perDay = byKey.get(key) ?? new Map<string, SessionDay>();
      const d = perDay.get(date) ?? { date, sessions: 0, engagedSessions: 0, keyEvents: 0 };
      d.sessions += n(0);
      d.engagedSessions += n(1);
      d.keyEvents += n(2);
      perDay.set(date, d);
      byKey.set(key, perDay);
    }
    const days = new Map([...byKey].map(([key, perDay]) => [key, [...perDay.values()].sort((x, y) => x.date.localeCompare(y.date))]));
    return { ga4: { state: "ok" }, days };
  } catch (err) {
    if (signal.aborted) throw err;
    console.error("media test: GA4 report failed:", err);
    return { ga4: { state: "error", message: ga4FailureMessage(err) }, days: none };
  }
}
