import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isCrossSiteWrite, isPortalRead } from "@/lib/request-guard";
import { lockedGate, BILLING_PATH, LOCKED_MESSAGE } from "@/lib/billing";
import { accessForSessionUser } from "@/lib/billing-store";
import { homeRedirect } from "@/lib/home-redirect";
import { needsWelcome, WELCOME_DONE_COOKIE, WELCOME_NEXT_COOKIE, WELCOME_NEXT_SECONDS } from "@/lib/welcome";
import { tierGate } from "@/lib/tier-gate";

// Paths that an unauthenticated visitor is allowed to reach. "/" is the
// public marketing landing page (the ad destination); "/blog" is the public,
// SEO-indexed blog; "/lp" holds the per-campaign ad landing pages.
const PUBLIC_PATHS = [
  "/",
  "/blog",
  "/lp",
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  // Where a password reset email leads (its token, or the session it gave, is checked by the page).
  "/reset-password",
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
  // Stripe's webhook (each event is checked against STRIPE_WEBHOOK_SECRET).
  "/api/billing/webhook",
];

// Accounts the gate found open, kept a minute per server instance so most
// requests skip the read. A locked answer is never kept: paying opens the
// account on the next request.
const OPEN_FOR_MS = 60_000;
const openUntil = new Map<string, number>();

async function isLocked(userId: string): Promise<boolean> {
  const now = Date.now();
  if ((openUntil.get(userId) ?? 0) > now) return false;
  let access;
  try {
    access = await accessForSessionUser(userId, now);
  } catch (e) {
    // A failed read lets the request through rather than lock everyone out.
    console.error("billing gate:", e instanceof Error ? e.message : e);
    return false;
  }
  if (access && access.level === "locked") return true;
  if (openUntil.size > 5000) openUntil.clear();
  openUntil.set(userId, now + OPEN_FOR_MS);
  return false;
}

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
  // sign-in, preserving where they were headed. ("/" has its own
  // rule below.)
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

  // Signed out, the home address goes to VizionIQ's page on the agency site. Temporary (307), never permanent: a
  // browser would remember a permanent one and keep sending a signed-in person there too.
  if (!user && pathname === "/") return NextResponse.redirect(homeRedirect(request.nextUrl.searchParams));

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

  // An account whose subscription has ended (lib/billing.ts): its pages go to
  // Billing and its API writes are refused, until the owner pays. Nothing is
  // gated while billing is off (no STRIPE_SECRET_KEY, or before the migration).
  // What each plan opens (the trial, Essentials) is the next check's.
  if (user && !isPublicPath(pathname)) {
    const gate = lockedGate(request.method, pathname);
    if (gate && (await isLocked(user.id))) {
      if (gate === "api") {
        const res = NextResponse.json({ error: LOCKED_MESSAGE, code: "billing" }, { status: 402 });
        supabaseResponse.cookies.getAll().forEach((cookie) => res.cookies.set(cookie));
        return res;
      }
      const url = request.nextUrl.clone();
      url.pathname = BILLING_PATH;
      url.search = "";
      return redirectKeepingSession(url);
    }
  }

  // An account opens only what its plan includes (lib/tiers.ts): an API route answers 403, a page goes to /locked,
  // which shows the plans and offers a demo. Public paths and portal reads are never a plan's to lock.
  if (user && !isPublicPath(pathname) && !portalApiCall) {
    const gate = await tierGate(user.id, user.created_at, pathname);
    if (!gate.allowed) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json(
          {
            error:
              gate.reason === "ended"
                ? "Your free trial has ended. Pick a plan or book a demo to open VizionIQ again."
                : gate.reason === "pro"
                  ? `${gate.label ?? "This"} is part of the Pro plan.`
                  : "This isn't part of the free trial. It opens with a plan.",
            code: gate.reason === "pro" ? "plan_locked" : "trial_locked",
          },
          { status: 403 }
        );
      }
      const url = request.nextUrl.clone();
      url.pathname = "/locked";
      url.search = "";
      if (gate.label) url.searchParams.set("f", gate.label);
      return redirectKeepingSession(url);
    }
  }

  // IMPORTANT: return supabaseResponse to keep cookies in sync.
  return supabaseResponse;
}
