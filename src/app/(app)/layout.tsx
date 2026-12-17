import { redirect } from "next/navigation";
import { Sidebar, MobileTabBar } from "@/components/Navigation";
import { OnboardingTour } from "@/components/OnboardingTour";
import { createClient } from "@/lib/supabase/server";
import { ThemeSync } from "@/components/theme/ThemeSync";
import { THEME_SCRIPT } from "@/lib/theme";
import Link from "next/link";
import { BILLING_PATH } from "@/lib/billing";
import { accessForSessionUser } from "@/lib/billing-store";

export default async function AppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Defense in depth: middleware already redirects, but never render the
  // app shell for a logged-out visitor.
  if (!user) {
    redirect("/sign-in");
  }

  const meta = user.user_metadata ?? {};
  const profile = {
    email: user.email ?? "",
    name: (meta.full_name as string) || (meta.name as string) || "",
    avatarUrl:
      (meta.avatar_url as string) || (meta.picture as string) || null,
  };

  // A failed card: a banner on every page until it's fixed or the grace period ends.
  const billing = await accessForSessionUser(user.id).catch(() => null);
  const graceEnds = billing?.level === "grace" && billing.graceEndsAt ? new Date(billing.graceEndsAt) : null;

  return (
    <div className="flex min-h-full">
      {/* Before the app paints, so a dark page never flashes light. */}
      <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      <ThemeSync />
      <Sidebar profile={profile} />
      <div className="flex min-h-screen flex-1 flex-col min-w-0">
        <MobileTabBar />
        {graceEnds && (
          <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900 sm:px-6">
            The last VizionIQ payment failed. Update the card by{" "}
            {graceEnds.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })} to keep the account
            open.{" "}
            <Link href={BILLING_PATH} className="font-medium underline">Billing</Link>
          </p>
        )}
        {children}
      </div>
      <OnboardingTour
        userId={user.id}
        introCompleted={Boolean(meta.intro_completed_v1)}
        completed={Boolean(meta.tour_completed_v1)}
      />
    </div>
  );
}
