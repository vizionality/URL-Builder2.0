import { NextRequest, NextResponse } from "next/server";
import { getAppUser } from "@/lib/team";
import { atLeast } from "@/lib/roles";
import { ADS_READ, exchangeMetaCode, fetchMetaUser, grantedPermissions, metaConfig } from "@/lib/meta-api";
import { getMetaConnection, saveMetaConnection } from "@/lib/meta-store";
import { metaSetupPath, type MetaResult } from "@/lib/meta-core";
import { recordActivity } from "@/lib/activity-store";

// Meta sends the person back here with ?code= and the state. The code is
// exchanged on the server, and the token is stored encrypted for the account.
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const params = req.nextUrl.searchParams;
  const back = new URL(metaSetupPath(req.cookies.get("meta_oauth_return")?.value), origin);
  const user = await getAppUser();
  if (!user) return NextResponse.redirect(new URL("/sign-in", origin));

  function done(result: MetaResult) {
    back.searchParams.set("meta", result);
    const res = NextResponse.redirect(back);
    res.cookies.delete("meta_oauth_state");
    res.cookies.delete("meta_oauth_return");
    return res;
  }

  // Only admins connect (like the start route): someone else could otherwise
  // finish a login begun outside the app.
  if (!atLeast(user.role, "admin")) return done("forbidden");
  const state = params.get("state");
  const cookieState = req.cookies.get("meta_oauth_state")?.value;
  if (!state || !cookieState || state !== cookieState) return done("error");
  const code = params.get("code");
  if (!code) return done(params.get("error") ? "cancelled" : "error");
  if (code.length > 2000) return done("error");

  const cfg = metaConfig(origin);
  if ("missing" in cfg) return done("not_configured");
  try {
    const { token, expiresAt } = await exchangeMetaCode(cfg, code);
    const granted = await grantedPermissions(token, cfg.appSecret);
    if (!granted.includes(ADS_READ)) return done("missing_permission");
    const metaUser = await fetchMetaUser(token, cfg.appSecret);
    const before = await getMetaConnection(user.id).catch(() => null);
    await saveMetaConnection(user.id, user.sessionUserId, metaUser, token, expiresAt);
    recordActivity(user, "sources.meta_connected", { login: metaUser.name, again: before?.metaUserId === metaUser.id });
    return done("connected");
  } catch {
    return done("error");
  }
}
