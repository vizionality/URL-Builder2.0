import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isCrossSiteWrite, isPortalRead } from "@/lib/request-guard";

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
  // Read-only client portals (the link's token is checked by the page).
  "/portal",
  "/api/portal",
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
    return NextResponse.redirect(url);
  }

  // IMPORTANT: return supabaseResponse to keep cookies in sync.
  return supabaseResponse;
}
