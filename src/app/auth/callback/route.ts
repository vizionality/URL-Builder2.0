import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-redirect";

const FAILURE = "Could not sign in with that provider.";

// A password reset link that didn't work goes back to asking for a new one.
function backToSignIn(origin: string, next: string) {
  if (next === "/reset-password") return NextResponse.redirect(`${origin}/forgot-password?link=failed`);
  return NextResponse.redirect(
    `${origin}/sign-in?error=${encodeURIComponent(FAILURE)}`
  );
}

// Exchanges the OAuth/PKCE code for a session, then redirects into the app.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  // Google/Supabase surface denials as error params (not a code).
  const oauthError =
    searchParams.get("error_description") ?? searchParams.get("error");
  // Only a path on this app, so `next` can't be used as an open redirect.
  const next = safeNextPath(searchParams.get("next"));

  if (oauthError) {
    // The provider itself refused (denied consent, not a test user, etc.).
    console.error("OAuth callback returned an error:", oauthError);
    return backToSignIn(origin, next);
  }

  if (!code) {
    // No code and no error usually means the callback was hit directly or the
    // one-time code was already consumed (e.g. a refresh/back navigation).
    console.error("OAuth callback missing code param.");
    return backToSignIn(origin, next);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (!error) {
    return NextResponse.redirect(`${origin}${next}`);
  }

  // Log the real reason (invalid/used code, missing PKCE verifier, etc.) so
  // failures are diagnosable from the server logs instead of a generic string.
  console.error("exchangeCodeForSession failed:", error.message);
  return backToSignIn(origin, next);
}
