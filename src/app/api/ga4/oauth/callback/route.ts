import { getAppUser } from "@/lib/team";
import { NextRequest, NextResponse } from "next/server";
import {
  EDIT_SCOPE,
  exchangeCode,
  fetchUserEmail,
  oauthRedirectUri,
  parseScopes,
  readEditReturn,
} from "@/lib/google-oauth";
import { getGa4Connection, saveGa4Token } from "@/lib/ga4-connection";
import { getPlan, listGoogleAccounts } from "@/lib/google-accounts";
import { canAddGoogleAccount } from "@/lib/plans";
import { atLeast } from "@/lib/roles";
import { googleAccess } from "@/lib/activity";
import { recordActivity } from "@/lib/activity-store";

// Handles the OAuth redirect: exchanges the code for a refresh token and stores it.
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = req.cookies.get("ga4_oauth_state")?.value;
  const returnCookie = req.cookies.get("ga4_oauth_return")?.value;
  // Allowing key events to be marked comes back to the dashboard page that asked.
  const editReturn = readEditReturn(returnCookie);
  const back = new URL(
    editReturn
      ? editReturn.path
      : returnCookie === "clients-new"
        ? "/clients/new"
        : `/integrations/${returnCookie === "search-console" || returnCookie === "google-ads" ? returnCookie : "google-analytics"}`,
    origin
  );
  const user = await getAppUser();
  if (!user) {
    return NextResponse.redirect(new URL("/sign-in", origin));
  }

  function redirectBack(status: string) {
    back.searchParams.set("ga4", status);
    const res = NextResponse.redirect(back);
    res.cookies.delete("ga4_oauth_state");
    res.cookies.delete("ga4_oauth_return");
    return res;
  }
  // The dashboard card knows only its own answers (edit_...).
  function fail(status: "forbidden" | "error" | "norefresh" | "plan_limit") {
    return redirectBack(editReturn ? "edit_error" : status);
  }

  // Only admins add Google logins (like the start route): someone else could
  // otherwise finish a consent they began outside the app.
  if (!atLeast(user.role, "admin")) return fail("forbidden");

  if (!state || !cookieState || state !== cookieState) return fail("error");
  if (!code) {
    // Google sends error=access_denied when the consent is cancelled.
    return editReturn && url.searchParams.get("error") === "access_denied" ? redirectBack("edit_missing") : fail("error");
  }

  try {
    const tokens = await exchangeCode(code, oauthRedirectUri(origin));
    if (!tokens.refresh_token) {
      // Google only returns a refresh token with prompt=consent; if missing,
      // the user likely denied or revoked access.
      return fail("norefresh");
    }
    const email = await fetchUserEmail(tokens.access_token).catch(() => null);
    // Which scopes the login granted (with include_granted_scopes, all of
    // them, not just the ones asked for this time).
    const scopes = parseScopes(tokens.scope);

    if (editReturn) {
      // Only for the login the client's Google Analytics reads with. Another
      // account chosen in Google's account chooser isn't saved: that would
      // quietly add a login.
      const conn = await getGa4Connection(user.id, editReturn.client);
      if (!conn?.property_id) return fail("error");
      if (!email || !conn.email || conn.email.toLowerCase() !== email.toLowerCase()) return redirectBack("edit_other_login");
      // Google lets people untick a permission on the consent screen.
      if (!scopes.includes(EDIT_SCOPE)) return redirectBack("edit_missing");
      // The new token carries the login's earlier scopes too, so it replaces
      // the old one wherever the login is used.
      await saveGa4Token(user.id, tokens.refresh_token, email, scopes);
      recordActivity(user, "sources.key_events_allowed", { login: email });
      return redirectBack("edit_allowed");
    }

    // Business plan: one Google login. Reconnecting the same one is fine.
    const [plan, accounts] = await Promise.all([getPlan(user.id), listGoogleAccounts(user.id).catch(() => [])]);
    if (!canAddGoogleAccount(plan, accounts.map((a) => a.email), email)) return fail("plan_limit");
    await saveGa4Token(user.id, tokens.refresh_token, email, scopes);
    recordActivity(user, "sources.google_connected", {
      login: email,
      again: Boolean(email && accounts.some((a) => a.email === email)),
      access: googleAccess(scopes),
    });
    // The Google Ads page opens the login that was just connected.
    if (returnCookie === "google-ads" && email) {
      const saved = (await listGoogleAccounts(user.id).catch(() => [])).find((a) => a.email === email);
      if (saved) back.searchParams.set("login", saved.id);
    }
    return redirectBack("connected");
  } catch {
    return fail("error");
  }
}
