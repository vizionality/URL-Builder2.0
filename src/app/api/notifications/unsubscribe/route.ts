import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { isUnsubscribeToken } from "@/lib/notifications";
import { NotificationsSetupError, unsubscribe } from "@/lib/notifications-store";

// Turns the daily email off for whoever the email's link was for: the token
// in ?t= (mail apps' one-click unsubscribe posts here, RFC 8058) or in a JSON
// body (the /unsubscribe page). Public, no sign-in; 30 a minute per address.
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!rateLimit(`unsubscribe:${ip}`, 30, 60_000).allowed) {
    return NextResponse.json({ error: "Too many requests. Try again in a minute." }, { status: 429 });
  }
  let token: unknown = req.nextUrl.searchParams.get("t");
  if (!token && (req.headers.get("content-type") ?? "").includes("application/json")) {
    const body = await req.json().catch(() => null);
    token = body?.token;
  }
  if (!isUnsubscribeToken(token)) return NextResponse.json({ error: "This unsubscribe link isn't complete." }, { status: 400 });
  try {
    if (!(await unsubscribe(token))) return NextResponse.json({ error: "This unsubscribe link isn't valid any more." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (!(e instanceof NotificationsSetupError)) console.error("notifications: unsubscribe failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Couldn't unsubscribe right now. Try again later." }, { status: 500 });
  }
}

// A visit (or a link checker) only opens the page that asks first.
export async function GET(req: NextRequest) {
  const t = req.nextUrl.searchParams.get("t") ?? "";
  const to = new URL("/unsubscribe", req.nextUrl.origin);
  if (t) to.searchParams.set("t", t.slice(0, 64));
  return NextResponse.redirect(to, 303);
}
