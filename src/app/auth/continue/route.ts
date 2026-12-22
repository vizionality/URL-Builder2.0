import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-redirect";
import { SIGNUP_PRODUCT_COOKIE } from "@/lib/signup-product";
import { WELCOME_DONE_COOKIE, WELCOME_DONE_SECONDS, WELCOME_NEXT_COOKIE } from "@/lib/welcome";

// After the welcome page: saves that the account has been welcomed, so the sign-up conversion is never sent
// again, then opens the page the person was going to, which the proxy kept in a cookie (lib/welcome.ts).
export async function GET(request: NextRequest) {
  const { origin } = new URL(request.url);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(`${origin}/sign-in`);

  // Only a path on this app, so the cookie can't send anyone to another site.
  const next = safeNextPath(request.cookies.get(WELCOME_NEXT_COOKIE)?.value);
  const res = NextResponse.redirect(`${origin}${next}`);
  res.cookies.delete(WELCOME_NEXT_COOKIE);
  res.cookies.delete(SIGNUP_PRODUCT_COOKIE);

  if (!user.user_metadata?.signup_tracked) {
    const { error } = await supabase.auth.updateUser({ data: { signup_tracked: true } });
    if (error) {
      // Without the flag the proxy would send them back to the welcome page: this browser skips it instead.
      console.error("Couldn't save that the account was welcomed:", error.message);
      res.cookies.set(WELCOME_DONE_COOKIE, "1", {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: WELCOME_DONE_SECONDS,
      });
    }
  }
  return res;
}
