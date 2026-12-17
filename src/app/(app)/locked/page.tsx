import Link from "next/link";
import { CalendarCheck, Lock } from "lucide-react";
import { Header } from "@/components/Header";
import { getAppUser } from "@/lib/team";
import { getPlanInfo } from "@/lib/google-accounts";
import { DEMO_URL } from "@/lib/trial";

// Where a trial account lands on a page its trial doesn't include (lib/trial.ts): the greyed-out sidebar items
// and tabs link here, and the proxy sends any other way in here too. `f` names the feature, for the heading only.
export default async function LockedPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const { f } = await searchParams;
  const feature = typeof f === "string" ? f.replace(/[^\p{L}\p{N} &'-]/gu, "").slice(0, 40).trim() : "";
  const me = await getAppUser();
  const info = me ? await getPlanInfo(me.id).catch(() => null) : null;
  const trial = info?.trial ?? null;
  const ended = trial?.expired === true;

  return (
    <>
      <Header title={feature || "Full VizionIQ"} subtitle={ended ? "Your free trial has ended" : "Not in your free trial"} />
      <main className="flex-1 bg-zinc-50 px-4 py-10 sm:px-6">
        <div className="mx-auto max-w-xl rounded-xl border border-zinc-200 bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-50 text-green-700">
            <Lock size={22} aria-hidden />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-zinc-900">
            {ended ? "Your free trial has ended" : `${feature || "This"} is part of the full VizionIQ`}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-zinc-600">
            {ended
              ? "The UTM Builder stays free. Book a demo and we'll open the full VizionIQ for you: the GA4 dashboard, donations, form submissions, ads, goals and the monthly report."
              : "Your free trial includes the GA4 reporting dashboard and the UTM Builder. Book a demo and we'll open the rest for you: donations, form submissions, ads, goals and the monthly report."}
          </p>
          {trial && !ended && (
            <p className="mt-3 text-xs text-zinc-500">
              {trial.daysLeft} days left in your trial.
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <a
              href={DEMO_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700"
            >
              <CalendarCheck size={16} aria-hidden />
              Book a demo
            </a>
            <Link
              href={ended ? "/app" : "/dashboard"}
              className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100"
            >
              {ended ? "Open the UTM Builder" : "Back to the GA4 dashboard"}
            </Link>
          </div>
        </div>
      </main>
    </>
  );
}
