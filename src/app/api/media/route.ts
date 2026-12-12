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
  imageCatalogRows,
  imageDailyRows,
  imageLinkRows,
  linkedAccounts,
} from "@/lib/google-ads-store";
import { adsDataStart } from "@/lib/google-ads-report";
import { buildGoogleImages, scoreUploads, type GoogleImage, type UploadImage, type UploadResults } from "@/lib/media-library";
import { MEDIA_MIGRATION, MediaSetupError, listUploads, viewUrls, type MediaAssetRow } from "@/lib/media-store";
import { getGa4Connection } from "@/lib/ga4-connection";
import { getAccessToken } from "@/lib/google-oauth";
import { batchRunReports, chunk, detectKeyMetric, ga4FailureMessage } from "@/lib/ga4-api";
import { pageFilterExpr, parsePageFilters } from "@/lib/ga4-filters";
import { applyBotFilter } from "@/lib/bot-filter";

export const maxDuration = 60;

// Image results are kept 120 days; a year is plenty.
const MAX_RANGE_DAYS = 366;
// utm_content values per GA4 report (up to five reports go in one batch).
const VALUES_PER_REPORT = 250;

type Ga4State = { state: "ok" | "not_connected" | "no_property" | "error"; message?: string };

// The Media Library: every image in the client's linked Google Ads accounts
// (from the nightly sync, never live from Google Ads) with its results in the
// range, and the images uploaded for this client with the GA4 sessions from
// links tagged with their utm_content. Each gets a 0-100 score from real
// results against similar images. Any team member with access to the client.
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
  const isAdmin = atLeast(me.role, "admin");

  try {
    const [google, rows] = await Promise.all([
      googleImages(me.id, client.id, isAdmin, startDate, endDate),
      listUploads(me.id, client.id),
    ]);
    const urls = await viewUrls(rows.flatMap((r) => (r.thumb_path ? [r.storage_path, r.thumb_path] : [r.storage_path])));
    const { ga4, results } = rows.length
      ? await uploadResults(me.id, client.slug, rows, startDate, endDate, req.signal)
      : { ga4: { state: "ok" } as Ga4State, results: new Map<string, UploadResults>() };
    const uploads = rows.map((r) => toUpload(r, urls, results));
    const scores = scoreUploads(uploads);
    for (const u of uploads) u.score = scores.get(u.key) ?? u.score;
    return NextResponse.json({
      state: "ok",
      startDate,
      endDate,
      canEdit: atLeast(me.role, "analyst"),
      isAdmin,
      // The client's website, to start a tagged link from.
      website: client.domain ?? null,
      google,
      uploads,
      ga4,
    });
  } catch (e) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    if (e instanceof MediaSetupError) return NextResponse.json({ state: "setup", migration: MEDIA_MIGRATION });
    if (e instanceof ImagesTooLargeError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

type GoogleSection = {
  state: "ok" | "setup" | "no_accounts" | "waiting";
  migration?: string;
  accounts: {
    customerId: string;
    name: string | null;
    currencyCode: string | null;
    // Its image library has synced at least once.
    synced: boolean;
    // The first day with image results (the first complete image sync went back 90 days).
    resultsFrom: string | null;
    updatedAt: string | null;
    problem: boolean;
    // Google's error text, for admins only.
    detail: string | null;
  }[];
  images: GoogleImage[];
  // The first day every synced account has image results for (or the 120 days kept).
  dataStart: string | null;
  // The image sync of the account updated longest ago.
  updatedAt: string | null;
};

async function googleImages(ownerId: string, clientId: string, isAdmin: boolean, startDate: string, endDate: string): Promise<GoogleSection> {
  const empty = { accounts: [], images: [], dataStart: null, updatedAt: null };
  let linked;
  try {
    linked = await linkedAccounts(ownerId, clientId);
  } catch (e) {
    // Without the Google Ads tables the uploads still work.
    if (e instanceof AdsSetupError) return { state: "setup", migration: e.migration, ...empty };
    throw e;
  }
  if (!linked.length) return { state: "no_accounts", ...empty };
  if (!hasImageColumns(linked[0])) return { state: "setup", migration: IMAGES_MIGRATION, ...empty };
  const accounts = linked.map((a) => ({
    customerId: a.customer_id,
    name: a.name,
    currencyCode: a.currency_code,
    synced: Boolean(a.images_synced_at),
    resultsFrom: adsDataStart(a.time_zone, a.images_backfilled_at ?? null),
    updatedAt: a.images_synced_at ?? null,
    problem: Boolean(a.images_error),
    detail: isAdmin ? (a.images_error ?? null) : null,
  }));
  const synced = accounts.filter((a) => a.synced);
  if (!synced.length) return { state: "waiting", ...empty, accounts };

  const kept = addDaysIso(new Date().toISOString().slice(0, 10), -IMAGES_RETENTION_DAYS);
  let dataStart = kept;
  let updatedAt: string | null = null;
  for (const a of synced) {
    if (a.resultsFrom && a.resultsFrom > dataStart) dataStart = a.resultsFrom;
    if (a.updatedAt && (!updatedAt || Date.parse(a.updatedAt) < Date.parse(updatedAt))) updatedAt = a.updatedAt;
  }
  const ids = synced.map((a) => a.customerId);
  const [catalog, links, daily] = await Promise.all([
    imageCatalogRows(ownerId, ids),
    imageLinkRows(ownerId, ids),
    imageDailyRows(ownerId, ids, startDate > kept ? startDate : kept, endDate),
  ]);
  return { state: "ok", accounts, images: buildGoogleImages(catalog, links, daily, { start: startDate, end: endDate }), dataStart, updatedAt };
}

// GA4 sessions, engaged sessions and key events from links tagged with each
// upload's utm_content (matched ignoring case), with the client's bot filter.
async function uploadResults(
  ownerId: string,
  slug: string,
  rows: MediaAssetRow[],
  startDate: string,
  endDate: string,
  signal: AbortSignal
): Promise<{ ga4: Ga4State; results: Map<string, UploadResults> | null }> {
  const conn = await getGa4Connection(ownerId, slug).catch(() => null);
  if (!conn?.refresh_token) return { ga4: { state: "not_connected" }, results: null };
  if (!conn.property_id) return { ga4: { state: "no_property" }, results: null };
  let token: string;
  try {
    token = await getAccessToken(conn.refresh_token);
  } catch {
    return { ga4: { state: "error", message: "Google auth expired. Reconnect Google Analytics." }, results: null };
  }
  const filters = parsePageFilters(new URLSearchParams());
  await applyBotFilter(filters, ownerId, slug);
  try {
    const keyMetric = await detectKeyMetric(conn.property_id, token, signal);
    const values = [...new Set(rows.map((r) => r.utm_content.toLowerCase()))];
    const bodies = chunk(values, VALUES_PER_REPORT).map((list) => ({
      dateRanges: [{ startDate, endDate }],
      dimensions: [{ name: "sessionManualAdContent" }],
      metrics: [{ name: "sessions" }, { name: "engagedSessions" }, { name: keyMetric }],
      limit: 10000,
      ...pageFilterExpr(filters, [{ filter: { fieldName: "sessionManualAdContent", inListFilter: { values: list, caseSensitive: false } } }]),
    }));
    const reports = await batchRunReports(conn.property_id, token, bodies, signal);
    const results = new Map<string, UploadResults>();
    for (const row of reports.flat()) {
      const key = (row.dimensionValues?.[0]?.value ?? "").toLowerCase();
      const n = (i: number) => Number(row.metricValues?.[i]?.value ?? 0) || 0;
      const acc = results.get(key) ?? { sessions: 0, engagedSessions: 0, keyEvents: 0 };
      acc.sessions += n(0);
      acc.engagedSessions += n(1);
      acc.keyEvents += n(2);
      results.set(key, acc);
    }
    return { ga4: { state: "ok" }, results };
  } catch (err) {
    if (signal.aborted) throw err;
    console.error("media: GA4 report failed:", err);
    return { ga4: { state: "error", message: ga4FailureMessage(err) }, results: null };
  }
}

function toUpload(r: MediaAssetRow, urls: Map<string, string>, results: Map<string, UploadResults> | null): UploadImage {
  const full = urls.get(r.storage_path) ?? null;
  return {
    kind: "upload",
    key: `u:${r.id}`,
    id: r.id,
    name: r.name,
    channel: r.channel,
    campaign: r.campaign,
    status: r.status,
    utmContent: r.utm_content,
    mimeType: r.mime_type,
    fileSize: Number(r.file_size) || 0,
    width: r.width,
    height: r.height,
    thumbUrl: (r.thumb_path ? urls.get(r.thumb_path) : null) ?? full,
    fullUrl: full,
    uploadedBy: r.uploaded_by,
    uploadedAt: r.uploaded_at,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
    results: results ? (results.get(r.utm_content.toLowerCase()) ?? { sessions: 0, engagedSessions: 0, keyEvents: 0 }) : null,
    score: { value: null, reason: "no_results", peers: 0, used: [] },
  };
}
