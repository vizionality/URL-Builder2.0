import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam } from "@/lib/clients";
import { NextRequest, NextResponse } from "next/server";
import { getGa4Connection } from "@/lib/ga4-connection";
import { EDIT_SCOPE, getAccessTokenInfo, isScopeError } from "@/lib/google-oauth";
import { clearKeyEventsCache, currentKeyEvents, ga4FailureMessage, runReport } from "@/lib/ga4-api";
import { isValidEventName, suggestKeyEvents } from "@/lib/key-event-suggestions";
import { recordActivity } from "@/lib/activity-store";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

async function context(request: Request) {
  const user = await getAppUser();
  if (!user) return { error: NextResponse.json({ error: "Not authenticated." }, { status: 401 }) };
  const conn = await getGa4Connection(user.id, clientParam(request)).catch(() => null);
  if (!conn?.property_id) return { error: NextResponse.json({ error: "No GA4 property selected." }, { status: 400 }) };
  try {
    const { token, scopes } = await getAccessTokenInfo(conn.refresh_token);
    return { propertyId: conn.property_id, token, scopes, login: conn.email };
  } catch {
    return { error: NextResponse.json({ error: "Google auth expired. Reconnect Google Analytics." }, { status: 401 }) };
  }
}

// The client's Google login hasn't let the app mark key events yet. Google is
// asked for that only when it's first needed: the card offers admins Allow in
// Google (/api/ga4/oauth/start?edit=1). The login's address is one every team
// member already gets from /api/ga4/connection.
function needsEdit(login: string | null) {
  return NextResponse.json(
    { code: "needs_edit", login, error: "Google hasn't allowed this app to mark key events for this client's Google login yet." },
    { status: 403 }
  );
}

// The property's events in the range with the ones worth marking as key events.
export async function GET(req: NextRequest) {
  const ctx = await context(req);
  if ("error" in ctx) return ctx.error;
  const startDate = req.nextUrl.searchParams.get("startDate") ?? "";
  const endDate = req.nextUrl.searchParams.get("endDate") ?? "";
  if (!ISO.test(startDate) || !ISO.test(endDate)) return NextResponse.json({ error: "Invalid date range." }, { status: 400 });
  try {
    const [rows, marked] = await Promise.all([
      runReport(ctx.propertyId, ctx.token, {
        dateRanges: [{ startDate, endDate }],
        dimensions: [{ name: "eventName" }],
        metrics: [{ name: "eventCount" }],
        orderBys: [{ desc: true, metric: { metricName: "eventCount" } }],
        limit: 200,
      }, req.signal),
      currentKeyEvents(ctx.propertyId, ctx.token, req.signal),
    ]);
    const events = rows.map((r) => ({
      name: r.dimensionValues?.[0]?.value ?? "",
      count: Number(r.metricValues?.[0]?.value ?? 0),
    }));
    return NextResponse.json({
      events,
      keyEvents: marked ? [...marked] : [],
      suggestions: suggestKeyEvents(events, marked ?? new Set()),
    });
  } catch (err) {
    console.error("key-events: report failed:", err);
    return NextResponse.json({ error: ga4FailureMessage(err) }, { status: 502 });
  }
}

// Mark an event as a key event in GA4 (counts from now on, not retroactively).
export async function POST(req: NextRequest) {
  // Team roles: needs at least analyst.
  const me = await getAppUser();
  const denied = me ? forbidUnless(me, "analyst") : null;
  if (denied) return denied;
  const ctx = await context(req);
  if ("error" in ctx) return ctx.error;
  const body = await req.json().catch(() => ({}));
  const eventName = String(body.eventName ?? "");
  if (!isValidEventName(eventName)) return NextResponse.json({ error: "Invalid event name." }, { status: 400 });
  // Google lists the login's scopes with its token; when it doesn't, Google's
  // own answer below tells.
  if (ctx.scopes && !ctx.scopes.includes(EDIT_SCOPE)) return needsEdit(ctx.login);
  const res = await fetch(`https://analyticsadmin.googleapis.com/v1beta/properties/${ctx.propertyId}/keyEvents`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ctx.token}`, "content-type": "application/json" },
    body: JSON.stringify({ eventName, countingMethod: "ONCE_PER_EVENT" }),
  });
  if (!res.ok) {
    const text = await res.text();
    console.error("key-events: create failed:", res.status, text);
    if (isScopeError(res.status, text)) return needsEdit(ctx.login);
    return NextResponse.json(
      {
        error:
          res.status === 403
            ? "Google refused: the Google login this client uses needs the Editor role on this GA4 property."
            : "Couldn't mark it as a key event. Try again or mark it in GA4 Admin > Events.",
      },
      { status: 502 }
    );
  }
  clearKeyEventsCache();
  // The connection above was the client's own, so its slug is one the person can see.
  if (me) recordActivity(me, "sources.key_event", { event: eventName }, clientParam(req));
  return NextResponse.json({ ok: true, eventName });
}
