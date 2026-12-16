import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { rateLimit } from "@/lib/rate-limit";
import { linkedAccounts } from "@/lib/google-ads-store";
import { readCampaignAreas } from "@/lib/google-ads";
import type { CampaignArea } from "@/lib/competitor-suggest";

export const maxDuration = 60;
// Accounts read per click (two Google Ads reads each).
const MAX_ACCOUNTS = 3;

// The places the client's Google Ads campaigns target, for Suggest
// competitors' area. Analysts and up; read-only Google Ads requests.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });
  const limit = rateLimit(`competitor-areas:${me.sessionUserId}`, 4, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const accounts = (await linkedAccounts(me.id, client.id).catch(() => [])).slice(0, MAX_ACCOUNTS);
  if (!accounts.length) return NextResponse.json({ areas: [], note: "No Google Ads account is linked to this client." });
  const results = await Promise.all(accounts.map(readCampaignAreas));
  const by = new Map<string, CampaignArea>();
  for (const r of results) {
    for (const a of r.areas) {
      const cur = by.get(a.name) ?? { ...a, campaigns: 0 };
      cur.campaigns += a.campaigns;
      by.set(a.name, cur);
    }
  }
  const areas = [...by.values()]
    .sort((a, b) => Number(a.type === "Country") - Number(b.type === "Country") || b.campaigns - a.campaigns || a.name.localeCompare(b.name))
    .slice(0, 30);
  const error = results.find((r) => r.error)?.error;
  return NextResponse.json({
    areas,
    note: areas.length ? null : error ?? "The campaigns target no named places (radius targets have no name).",
  });
}
