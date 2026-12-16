import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { rateLimit } from "@/lib/rate-limit";
import { MAX_TOPIC_CHARS, questionsFrom } from "@/lib/customer-questions";
import { SearchApiError, searchApi, searchApiConfigured } from "@/lib/searchapi";

// Customer questions for a topic (Content and Campaign Plans): one Google
// search through SearchApi with only the topic. Analysts and up.
export async function GET(req: NextRequest) {
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  if (!searchApiConfigured()) return NextResponse.json({ error: "This needs SEARCHAPI_API_KEY in Vercel." }, { status: 501 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TOPIC_CHARS);
  if (q.length < 3) return NextResponse.json({ error: "Type a topic first." }, { status: 400 });
  const limit = rateLimit(`questions:${me.sessionUserId}`, 10, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many searches. Wait a minute." }, { status: 429 });
  try {
    return NextResponse.json(questionsFrom(await searchApi({ engine: "google", q }, req.signal)));
  } catch (e) {
    return NextResponse.json({ error: e instanceof SearchApiError ? e.message : "The search failed." }, { status: 502 });
  }
}
