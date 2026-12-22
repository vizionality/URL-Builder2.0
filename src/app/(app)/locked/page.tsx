import Link from "next/link";
import { Lock } from "lucide-react";
import { Header } from "@/components/Header";
import { PlanCheckoutCards, type CheckoutMode } from "@/components/billing/PlanCheckoutCards";
import { canSelfServe, isLiveStatus } from "@/lib/billing";
import { getBilling } from "@/lib/billing-store";
import { billingConfigured, planPrices } from "@/lib/stripe";
import { hasNonprofitClient } from "@/lib/clients";
import { getAppUser } from "@/lib/team";
import { getPlanInfo } from "@/lib/google-accounts";
import { planName } from "@/lib/plans";
import { tierOf } from "@/lib/tiers";

// Where a locked page or feature leads (lib/tiers.ts): the greyed-out sidebar items and tabs link here, and the proxy
// sends any other way in here too. It says why it's locked and shows the plans: the account owner can subscribe to
// Essentials or Pro here (Stripe Checkout), and Managed books a demo. `f` names the feature, for the heading only.
export default async function LockedPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const { f } = await searchParams;
  const feature = typeof f === "string" ? f.replace(/[^\p{L}\p{N} &'-]/gu, "").slice(0, 40).trim() : "";
  const me = await getAppUser();
  const [info, nonprofit] = me ? await Promise.all([getPlanInfo(me.id).catch(() => null), hasNonprofitClient(me.id)]) : [null, false];
  const tier = info ? tierOf(info.plan, info.trial) : "full";
  const trial = info?.trial ?? null;
  const name = feature && feature !== "VizionIQ plans" ? feature : "";
  const mode = me && info ? await checkoutMode(me.id, me.role, info.plan) : "demo";
  const prices = planPrices();
  const ready = {
    essentials: { month: Boolean(prices.essentials_month), year: Boolean(prices.essentials_year) },
    pro: { month: Boolean(prices.pro_month), year: Boolean(prices.pro_year) },
  };

  const heading =
    tier === "ended"
      ? "Your free trial has ended"
      : tier === "trial"
        ? name
          ? `${name} opens with a plan`
          : `Your free trial has ${trial?.daysLeft ?? 0} ${trial?.daysLeft === 1 ? "day" : "days"} left`
        : tier === "essentials"
          ? `${name || "This"} is part of Pro`
          : name
            ? `${name} needs a bigger plan`
            : "VizionIQ plans";
  const body =
    tier === "ended"
      ? "Pick a plan to open VizionIQ again. Everything you set up is still here: your clients, dashboards, plans and settings."
      : tier === "trial"
        ? name
          ? "It uses a paid search service, so it isn't part of the free trial. The rest of VizionIQ is yours to try until your trial ends."
          : "When it ends, pick a plan to keep going. Everything you set up stays."
        : tier === "essentials"
          ? `Your Essentials plan covers the ${nonprofit ? "nonprofit core" : "core reports and tools"}. Pro opens everything in VizionIQ for up to 3 clients and your team.`
          : `You're on the ${info ? planName(info.plan) : "current"} plan. Book a demo and we'll find the right one.`;
  const highlight = tier === "essentials" || (tier === "trial" && name) ? "pro" : null;

  return (
    <>
      <Header title={name || "VizionIQ plans"} subtitle={info ? `Your plan: ${planName(info.plan)}` : "Plans"} />
      <main className="flex-1 bg-zinc-50 px-4 py-10 sm:px-6">
        <div className="mx-auto max-w-5xl">
          <div className="mx-auto max-w-xl text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-50 text-green-700">
              <Lock size={22} aria-hidden />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-zinc-900">{heading}</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-600">{body}</p>
          </div>
          <div className="mt-8">
            <PlanCheckoutCards mode={mode} ready={ready} highlight={highlight} current={info?.plan ?? null} nonprofit={nonprofit} />
          </div>
          {tier !== "ended" && (
            <p className="mt-6 text-center text-sm text-zinc-500">
              <Link href="/dashboard" className="font-medium text-green-700 hover:underline">
                Back to the dashboard
              </Link>
            </p>
          )}
        </div>
      </main>
    </>
  );
}

// What the Essentials and Pro cards offer this person. If billing can't be read, they book a demo, as before billing.
async function checkoutMode(userId: string, role: string, plan: string): Promise<CheckoutMode> {
  if (!billingConfigured()) return "demo";
  const account = await getBilling(userId).catch(() => undefined);
  if (account === undefined) return "demo";
  if (!canSelfServe(plan, Boolean(account?.comped))) return "demo";
  if (role !== "owner") return "owner";
  return isLiveStatus(account?.status) ? "change" : "subscribe";
}
