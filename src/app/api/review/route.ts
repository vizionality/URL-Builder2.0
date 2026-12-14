import { after, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { CampaignPlansSetupError } from "@/lib/campaign-plan-store";
import { TOKEN_RE, touchLink } from "@/lib/campaign-plan-review-store";
import { clientIp, reviewAccess, reviewPage } from "@/lib/plan-review-access";

export const maxDuration = 30;

const noStore = { "cache-control": "no-store" };

// A campaign plan's review page data (public, by the review link's token
// `t`): the latest version sent, what changed in it and the comments. 401
// with `locked` until the link's password is entered in this browser.
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("t") ?? "";
  // Only a real token goes into the rate limit's key.
  if (!TOKEN_RE.test(token)) return NextResponse.json({ error: "This link isn't active." }, { status: 404, headers: noStore });
  if (!rateLimit(`review-read:${clientIp(req)}:${token}`, 60, 60_000).allowed) {
    return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: noStore });
  }
  try {
    const access = await reviewAccess(token);
    if (!access.ok && access.status === 401) {
      return NextResponse.json({ error: "Enter the password to see this plan.", locked: true, client: { name: access.clientName } }, { status: 401, headers: noStore });
    }
    if (!access.ok) return NextResponse.json({ error: "This link isn't active." }, { status: 404, headers: noStore });
    const page = await reviewPage(access.review);
    if (!page) return NextResponse.json({ error: "This link isn't active." }, { status: 404, headers: noStore });
    const linkId = access.review.link.id;
    after(() => touchLink(linkId).catch(() => {}));
    return NextResponse.json(page, { headers: noStore });
  } catch (err) {
    if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: "This link isn't active." }, { status: 404, headers: noStore });
    console.error("Plan review: couldn't load:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return NextResponse.json({ error: "Couldn't load the plan. Try again." }, { status: 500, headers: noStore });
  }
}
