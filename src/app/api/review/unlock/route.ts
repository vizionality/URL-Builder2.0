import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { isJsonRequest } from "@/lib/request-guard";
import { LINK_PASSWORD_MAX } from "@/lib/campaign-plan-review";
import { TOKEN_RE, linkByToken } from "@/lib/campaign-plan-review-store";
import { clientIp, reviewCookieName, reviewCookieValue, reviewPasswordOk } from "@/lib/plan-review-access";

// The password of a campaign plan's review link (public, JSON only): sets a
// cookie that opens it in this browser for 30 days, or until the password
// changes. A token that can't be a link's is turned away before the rate
// limit, whose keys hold only real tokens; a password longer than any link's
// can't be right and isn't hashed.
export async function POST(req: Request) {
  if (!isJsonRequest(req)) return NextResponse.json({ error: "Invalid request." }, { status: 415 });
  const body: unknown = await req.json().catch(() => null);
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const token = typeof o.t === "string" ? o.t : "";
  if (!TOKEN_RE.test(token)) return NextResponse.json({ error: "This link isn't active." }, { status: 404 });
  const password = typeof o.password === "string" ? o.password : "";
  if (!rateLimit(`review-unlock:${clientIp(req)}:${token}`, 10, 10 * 60_000).allowed) {
    return NextResponse.json({ error: "Too many attempts. Try again in a few minutes." }, { status: 429 });
  }
  const link = password.length <= LINK_PASSWORD_MAX ? await linkByToken(token).catch(() => null) : null;
  if (!link || !reviewPasswordOk(link, password)) {
    return NextResponse.json({ error: "That password isn't right." }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(reviewCookieName(link), reviewCookieValue(link), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
