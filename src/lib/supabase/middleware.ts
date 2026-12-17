import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isCrossSiteWrite, isPortalRead } from "@/lib/request-guard";
import { needsWelcome, WELCOME_DONE_COOKIE, WELCOME_NEXT_COOKIE, WELCOME_NEXT_SECONDS } from "@/lib/welcome";
import { trialGate } from "@/lib/trial-gate";
import { trialExcludedLabel } from "@/lib/trial";

// Paths that an unauthenticated visitor is allowed to reach. "/" is the
// public marketing landing page (the ad destination); "/blog" is the public,
// SEO-indexed blog; "/lp" holds the per-campaign ad landing pages.
const PUBLIC_PATHS = [
  "/",
  "/blog",
  "/lp",
  "/sign-in",
  "/sign-up",
  "/auth",
  "/privacy",
  "/terms",
  // The generated link preview (app/opengraph-image.tsx): social sites fetch it signed out.
  "/opengraph-image",
  // Read-only client portals (the link's token is checked by the page).
  "/portal",
  "/api/portal",
  // Campaign plan review links: the client reads, comments and approves
  // without an account (each route checks the link's token and password).
  "/review",
  "/api/review",
  // Donation key request links: the client pastes their platform's API key
  // without an account (the route checks the link's token).
  "/connect",
  "/api/connect",
  // One-line tracking snippet: the script and its collector are public.
  "/t.js",
  "/api/collect",
  // Vercel Cron jobs (each route checks CRON_SECRET itself).
  "/api/cron",
  // The daily email's unsubscribe link (its token says whose email it is).
  "/unsubscribe",
  "/api/notifications/unsubscribe",
];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`)
  );
}

export async function updateSession(request: NextRequest) {
  // Writes to the API only from the app's own pages (see request-guard.ts).
  if (isCrossSiteWrite(request.method, request.nextUrl.pathname, request.headers.get("sec-fetch-site"))) {
    return NextResponse.json(
      { error: "Requests from other sites can't change anything here.", code: "cross_site" },
      { status: 403 }
    );
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // IMPORTANT: do not run code between createServerClient and getUser.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  // Logged-out visitor trying to reach a protected app page -> send to
  // sign-in, preserving where they were headed. (The public landing at "/"
  // is reached directly, with no redirect, so ad params stay intact.)
  // Data reads from a client portal carry the link's token; the API route
  // checks it (only read-only routes accept it).
  const portalApiCall = isPortalRead(request.method, pathname, request.nextUrl.searchParams.has("share"));
  if (!user && !isPublicPath(pathname) && !portalApiCall) {
    const url = request.nextUrl.clone();
    url.pathname = "/sign-in";
    url.searchParams.set("redirectedFrom", pathname);
    return NextResponse.redirect(url);
  }

  // A redirect for a signed-in visitor keeps the session cookies getUser may have just refreshed.
  function redirectKeepingSession(url: URL) {
    const res = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((cookie) => res.cookies.set(cookie));
    return res;
  }

  // Logged-in user on the landing or auth pages -> send to the Dashboard.
  if (
    user &&
    (pathname === "/" ||
      pathname === "/sign-in" ||
      pathname === "/sign-up")
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return redirectKeepingSession(url);
  }

  // A new account's first page load in the app goes to the welcome page once, which sends the sign-up
  // conversion from a public page (lib/welcome.ts). The page they were opening waits in a cookie, so it never
  // shows in the welcome page's address.
  if (
    user &&
    needsWelcome({
      method: request.method,
      pathname,
      publicPath: isPublicPath(pathname),
      fetchDest: request.headers.get("sec-fetch-dest"),
      accept: request.headers.get("accept"),
      rsc: request.headers.has("rsc"),
      signupTracked: Boolean(user.user_metadata?.signup_tracked),
      createdAt: user.created_at,
      welcomeDone: request.cookies.has(WELCOME_DONE_COOKIE),
      now: Date.now(),
    })
  ) {
    const url = request.nextUrl.clone();
    url.pathname = "/welcome";
    url.search = "";
    const res = redirectKeepingSession(url);
    res.cookies.set(WELCOME_NEXT_COOKIE, `${pathname}${request.nextUrl.search}`, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: WELCOME_NEXT_SECONDS,
    });
    return res;
  }

  // A trial account opens only what its trial includes (lib/trial.ts): an API route answers 403, a page goes to
  // /locked, which offers a demo. Public paths and portal reads are never a trial's to lock.
  if (user && !isPublicPath(pathname) && !portalApiCall) {
    const gate = await trialGate(user.id, user.created_at, pathname);
    if (!gate.allowed) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json(
          {
            error: gate.expired
              ? "Your free trial has ended. Book a demo to open the full VizionIQ."
              : "This isn't part of the free trial. Book a demo to open it.",
            code: "trial_locked",
          },
          { status: 403 }
        );
      }
      const url = request.nextUrl.clone();
      url.pathname = "/locked";
      url.search = "";
      const excluded = trialExcludedLabel(pathname);
      if (excluded) url.searchParams.set("f", excluded);
      return redirectKeepingSession(url);
    }
  }

  // IMPORTANT: return supabaseResponse to keep cookies in sync.
  return supabaseResponse;
}
