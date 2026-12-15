// The client's side of a campaign plan's review: the public page
// /review/<token> and the routes under /api/review. The link is found by its
// token, its password (when it has one) is proven by a cookie, and the client
// sees the latest version sent, never the plan as the team is editing it.
// Server-only.
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { checkPassword, unlockCookieValue } from "@/lib/portal";
import { rateLimit } from "@/lib/rate-limit";
import { isJsonRequest } from "@/lib/request-guard";
import { getClientForLink } from "@/lib/clients";
import { getPlanForReview, type PlanRecord } from "@/lib/campaign-plan-store";
import { TOKEN_RE, getVersion, linkByToken, listComments, type ReviewLinkRow, type VersionInfo } from "@/lib/campaign-plan-review-store";
import {
  baseVersionFor,
  clientPlan,
  decisionProblem,
  diffPlans,
  publicComment,
  type Decision,
  type PlanDiff,
  type ReviewComment,
} from "@/lib/campaign-plan-review";
import type { Plan, PlanStatus } from "@/lib/campaign-plans";
import { pickRefs, type PickView } from "@/lib/campaign-plan-images";
import { pickViews } from "@/lib/plan-image-files";

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

// The cookie proving the link's password was entered in this browser. It
// changes with the password, so a new password locks everyone out again.
export function reviewCookieName(link: Pick<ReviewLinkRow, "id">): string {
  return `review_${link.id.replace(/-/g, "")}`;
}

export function reviewCookieValue(link: Pick<ReviewLinkRow, "token" | "passwordHash">): string {
  return unlockCookieValue({ token: link.token, password_hash: link.passwordHash });
}

export function reviewPasswordOk(link: ReviewLinkRow, password: string): boolean {
  return Boolean(link.passwordHash) && checkPassword(password, link.passwordHash as string);
}

async function unlocked(link: ReviewLinkRow): Promise<boolean> {
  if (!link.passwordHash) return true;
  return (await cookies()).get(reviewCookieName(link))?.value === reviewCookieValue(link);
}

export type ReviewTarget = { link: ReviewLinkRow; plan: PlanRecord & { clientId: string }; client: { slug: string; name: string } };

export type ReviewAccess = { ok: true; review: ReviewTarget } | { ok: false; status: 404 } | { ok: false; status: 401; clientName: string };

// The link's plan and client, when the link is in use, the plan was sent and
// (with a password) this browser entered it.
export async function reviewAccess(token: string): Promise<ReviewAccess> {
  const link = await linkByToken(token);
  if (!link) return { ok: false, status: 404 };
  const plan = await getPlanForReview(link.ownerId, link.planId);
  if (!plan || plan.sentVersion === null) return { ok: false, status: 404 };
  const client = await getClientForLink(link.ownerId, plan.clientId);
  if (!client) return { ok: false, status: 404 };
  if (!(await unlocked(link))) return { ok: false, status: 401, clientName: client.name };
  return { ok: true, review: { link, plan, client: { slug: client.slug, name: client.name } } };
}

// A change from the review page (its link's token in `t`): JSON only, a few a
// minute per visitor and link, and only once the link's password was entered.
// A token that can't be a link's is turned away before the rate limit, whose
// keys hold only real tokens.
export async function reviewRequest(
  req: Request,
  bucket: string,
  perMinute: number
): Promise<{ review: ReviewTarget; body: Record<string, unknown> } | { error: NextResponse }> {
  if (!isJsonRequest(req)) return { error: NextResponse.json({ error: "Invalid request." }, { status: 415 }) };
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: NextResponse.json({ error: "Invalid request." }, { status: 400 }) };
  const o = body as Record<string, unknown>;
  const token = typeof o.t === "string" ? o.t : "";
  if (!TOKEN_RE.test(token)) return { error: NextResponse.json({ error: "This link isn't active." }, { status: 404 }) };
  if (!rateLimit(`${bucket}:${clientIp(req)}:${token}`, perMinute, 60_000).allowed) {
    return { error: NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 }) };
  }
  const access = await reviewAccess(token);
  if (!access.ok && access.status === 401) {
    return { error: NextResponse.json({ error: "Enter the password to see this plan.", locked: true }, { status: 401 }) };
  }
  if (!access.ok) return { error: NextResponse.json({ error: "This link isn't active." }, { status: 404 }) };
  return { review: access.review, body: o };
}

export type ReviewPage = {
  client: { name: string };
  plan: {
    title: string;
    status: PlanStatus;
    version: number;
    kind: VersionInfo["kind"];
    sentAt: string;
    // The team's note with this version.
    note: string | null;
    decision: Decision | null;
    decidedBy: string | null;
    decidedAt: string | null;
    decidedVersion: number | null;
    approvedVersion: number | null;
    content: Plan;
  };
  // What changed since the version before (for a final version, since the
  // one the client approved).
  changes: (PlanDiff & { since: number }) | null;
  comments: ReviewComment[];
  // Whether the client can approve or ask for changes now.
  canDecide: boolean;
  // The images picked for the version's ad groups, to show them, by ref.
  images: Record<string, PickView>;
};

// What the review page shows: the latest version sent, what changed in it,
// and the comments (without the team's own details).
export async function reviewPage(r: ReviewTarget): Promise<ReviewPage | null> {
  const { plan, link } = r;
  const version = plan.sentVersion;
  if (version === null) return null;
  const [current, comments] = await Promise.all([getVersion(link.ownerId, plan.id, version), listComments(link.ownerId, plan.id)]);
  if (!current) return null;
  const baseNumber = baseVersionFor(current.kind, version, plan.approvedVersion);
  const [base, images] = await Promise.all([
    baseNumber !== null ? getVersion(link.ownerId, plan.id, baseNumber) : Promise.resolve(null),
    // The plan still reads without its pictures.
    pickViews(link.ownerId, plan.clientId, pickRefs(current.plan)).catch((err) => {
      console.error("Plan review: couldn't read the picked images:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
      return {};
    }),
  ]);
  return {
    client: { name: r.client.name },
    plan: {
      title: current.title,
      status: plan.status,
      version,
      kind: current.kind,
      sentAt: current.createdAt,
      note: current.note,
      decision: plan.decision,
      decidedBy: plan.decidedBy,
      decidedAt: plan.decidedAt,
      decidedVersion: plan.decidedVersion,
      approvedVersion: plan.approvedVersion,
      // Saved without the team's notes; cleared again in case.
      content: clientPlan(current.plan),
    },
    changes: base ? { ...diffPlans(base.plan, current.plan), since: base.version } : null,
    comments: comments.map(publicComment),
    canDecide: decisionProblem({ status: plan.status, sentVersion: version, latestKind: current.kind }, version) === null,
    images,
  };
}
