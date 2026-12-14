import { forbidUnless, getAppUser } from "@/lib/team";
import { NextRequest, NextResponse } from "next/server";
import { buildAuthUrl, editReturnCookie, oauthRedirectUri } from "@/lib/google-oauth";
import { getGa4Connection } from "@/lib/ga4-connection";
import { clientParam } from "@/lib/clients";

const EMAIL = /^[^\s@]+@[^\s@]+$/;

// Kicks off the Google OAuth consent flow.
export async function GET(req: NextRequest) {
  // Team roles: needs at least admin.
  const me = await getAppUser();
  const denied = me ? forbidUnless(me, "admin") : null;
  if (denied) return denied;
  const origin = req.nextUrl.origin;
  const user = await getAppUser();
  if (!user) {
    return NextResponse.redirect(new URL("/sign-in", origin));
  }

  const state = crypto.randomUUID();
  // ?ads=1 asks for Google Ads only (incremental: the login keeps its other
  // scopes), ?ads=all reconnects a revoked login with everything; ?login_hint=
  // preselects the login being reconnected. ?edit=1 asks only for marking key
  // events, for the client's own GA4 login, then returns to the dashboard page
  // in ?next=.
  const params = req.nextUrl.searchParams;
  const edit = params.get("edit") === "1";
  const editReturn = edit ? editReturnCookie(params.get("next"), clientParam(req)) : null;
  if (edit && !editReturn) return NextResponse.json({ error: "Invalid page to return to." }, { status: 400 });
  const ads = params.get("ads");
  let hint = params.get("login_hint") ?? "";
  if (edit) {
    // The login the client's Google Analytics reads with, looked up here so the
    // page never needs its address.
    const conn = await getGa4Connection(user.id, clientParam(req)).catch(() => null);
    hint = conn?.email ?? "";
  }
  const authUrl = buildAuthUrl(oauthRedirectUri(origin), state, {
    scopes: edit ? "edit" : ads === "1" ? "ads" : ads === "all" ? "all" : "default",
    loginHint: EMAIL.test(hint) && hint.length <= 254 ? hint : undefined,
  });

  const res = NextResponse.redirect(authUrl);
  res.cookies.set("ga4_oauth_state", state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  // Where to land afterwards: an integration's setup page, or the dashboard
  // page that asked to mark a key event. Without one, a cookie left by a
  // consent someone abandoned mustn't steer this one.
  const back = editReturn ?? params.get("return");
  if (
    back &&
    (editReturn || back === "search-console" || back === "google-analytics" || back === "google-ads" || back === "clients-new")
  ) {
    res.cookies.set("ga4_oauth_return", back, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  } else {
    res.cookies.delete("ga4_oauth_return");
  }
  return res;
}
