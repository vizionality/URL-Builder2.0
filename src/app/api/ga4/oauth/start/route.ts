import { forbidUnless, getAppUser } from "@/lib/team";
import { NextRequest, NextResponse } from "next/server";
import { buildAuthUrl, oauthRedirectUri } from "@/lib/google-oauth";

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
  // preselects the login being reconnected.
  const params = req.nextUrl.searchParams;
  const ads = params.get("ads");
  const hint = params.get("login_hint") ?? "";
  const authUrl = buildAuthUrl(oauthRedirectUri(origin), state, {
    scopes: ads === "1" ? "ads" : ads === "all" ? "all" : "default",
    loginHint: /^[^\s@]+@[^\s@]+$/.test(hint) && hint.length <= 254 ? hint : undefined,
  });

  const res = NextResponse.redirect(authUrl);
  res.cookies.set("ga4_oauth_state", state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  // Where to land afterwards: an integration's setup page.
  const back = params.get("return");
  if (back === "search-console" || back === "google-analytics" || back === "google-ads" || back === "clients-new") {
    res.cookies.set("ga4_oauth_return", back, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
  }
  return res;
}
