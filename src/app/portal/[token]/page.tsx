import type { Metadata } from "next";
import { getClientBySlug } from "@/lib/clients";
import { pickPortalMonth, portalMonths } from "@/lib/client-report";
import { listReportShares } from "@/lib/client-report-store";
import { todayUtc } from "@/lib/dates";
import { getShareByToken, isUnlocked } from "@/lib/portal";
import { accountPaused } from "@/lib/billing-store";
import { PortalPassword, PortalView } from "@/components/portal/PortalView";

export const metadata: Metadata = { title: "Client dashboard", robots: { index: false, follow: false } };

// Read-only client portal: one client's dashboards through a share link, no
// account, plus the monthly reports shared from the Reports page
// (`?report=YYYY-MM` opens on one).
export default async function PortalPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const { report } = await searchParams;
  const share = await getShareByToken(token);
  const client = share ? await getClientBySlug(share.user_id, share.client_slug).catch(() => null) : null;
  if (!share || !client) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 text-center">
        <div>
          <p className="text-lg font-semibold text-zinc-900">This link isn&apos;t active</p>
          <p className="mt-1 text-sm text-zinc-500">It may have been turned off. Ask your agency for a new link.</p>
        </div>
      </main>
    );
  }
  if (await accountPaused(share.user_id)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 text-center">
        <div>
          <p className="text-lg font-semibold text-zinc-900">This report is paused</p>
          <p className="mt-1 text-sm text-zinc-500">Ask your agency when it will be back.</p>
        </div>
      </main>
    );
  }
  if (!(await isUnlocked(share))) return <PortalPassword token={token} clientName={client.name} />;
  // Without the sharing table (its migration not run yet) the portal shows no reports.
  const shared = await listReportShares(share.user_id, client.id).catch(() => []);
  const today = todayUtc();
  const months = portalMonths(shared.map((s) => s.month), today);
  return (
    <PortalView
      token={token}
      clientName={client.name}
      hasSearchConsole={Boolean(client.gsc_site_url)}
      reportMonths={months}
      initialReport={typeof report === "string" ? pickPortalMonth(report, months) : null}
      thisMonth={today.slice(0, 7)}
    />
  );
}
