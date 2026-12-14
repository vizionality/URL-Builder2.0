import type { Metadata } from "next";
import { after } from "next/server";
import { CampaignPlansSetupError } from "@/lib/campaign-plan-store";
import { touchLink } from "@/lib/campaign-plan-review-store";
import { reviewAccess, reviewPage, type ReviewPage } from "@/lib/plan-review-access";
import { ClientReview, ReviewPassword } from "@/components/review/ClientReview";

export const metadata: Metadata = { title: "Campaign plan review", robots: { index: false, follow: false } };
// Always the plan as it is now: the team can send a new version at any time.
export const dynamic = "force-dynamic";

type Loaded =
  | { kind: "ok"; page: ReviewPage; linkId: string }
  | { kind: "locked"; clientName: string }
  | { kind: "inactive" }
  | { kind: "error" };

async function load(token: string): Promise<Loaded> {
  try {
    const access = await reviewAccess(token);
    if (!access.ok) return access.status === 401 ? { kind: "locked", clientName: access.clientName } : { kind: "inactive" };
    const page = await reviewPage(access.review);
    return page ? { kind: "ok", page, linkId: access.review.link.id } : { kind: "inactive" };
  } catch (err) {
    // Before the review migration runs, no link can work.
    if (err instanceof CampaignPlansSetupError) return { kind: "inactive" };
    console.error("Plan review page: couldn't load:", err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return { kind: "error" };
  }
}

function Notice({ title, text }: { title: string; text: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 text-center">
      <div>
        <p className="text-lg font-semibold text-zinc-900">{title}</p>
        <p className="mt-1 text-sm text-zinc-500">{text}</p>
      </div>
    </main>
  );
}

// A campaign plan sent to the client for review: public by its link (no
// account), behind the link's password when it has one. The client reads the
// latest version sent, comments and approves or asks for changes.
export default async function PlanReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const loaded = await load(token);
  if (loaded.kind === "locked") return <ReviewPassword token={token} clientName={loaded.clientName} />;
  if (loaded.kind === "error") return <Notice title="Couldn't load the plan" text="Reload the page to try again." />;
  if (loaded.kind === "inactive") return <Notice title="This link isn't active" text="It may have been turned off. Ask the team for a new link." />;
  const { linkId } = loaded;
  after(() => touchLink(linkId).catch(() => {}));
  return <ClientReview token={token} initial={loaded.page} />;
}
