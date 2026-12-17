// One monthly AI budget per account (AI_MONTHLY_BUDGET_USD, default $20),
// shared by Ask AI, Content, Campaign Creator's suggestions, report summaries
// and Campaign Plans. A trial account, during its trial and on the free GA4
// dashboard and UTM Builder after it, gets the smaller of that and
// AI_TRIAL_BUDGET_USD (default $5), so a wave of sign-ups can't run up a big
// bill. Server-only.
import { AiSetupError, spendSince } from "@/lib/ai-answers-store";
import { AiUsageSetupError, usageSpendSince } from "@/lib/ai-usage-store";
import { ContentSetupError, contentSpendSince } from "@/lib/content-store";
import { monthlyBudget, monthStartIso } from "@/lib/explain";
import { getPlan } from "@/lib/google-accounts";

export const DEFAULT_TRIAL_BUDGET_USD = 5;

// The trial cap: AI_TRIAL_BUDGET_USD when it's a number of 0 or more, else the default.
export function trialBudget(raw: string | undefined): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : DEFAULT_TRIAL_BUDGET_USD;
}

// What the account's AI calls cost this month, and the cap. A feature whose
// table isn't set up yet has spent nothing.
export async function aiMonthUsage(ownerId: string, now = new Date()): Promise<{ spent: number; cap: number }> {
  const full = monthlyBudget(process.env.AI_MONTHLY_BUDGET_USD);
  const plan = await getPlan(ownerId);
  const cap = plan === "trial" ? Math.min(full, trialBudget(process.env.AI_TRIAL_BUDGET_USD)) : full;
  const since = monthStartIso(now);
  const [ask, content, other] = await Promise.all([
    spendSince(ownerId, since).catch((err) => {
      if (err instanceof AiSetupError) return 0;
      throw err;
    }),
    contentSpendSince(ownerId, since).catch((err) => {
      if (err instanceof ContentSetupError) return 0;
      throw err;
    }),
    usageSpendSince(ownerId, since).catch((err) => {
      if (err instanceof AiUsageSetupError) return 0;
      throw err;
    }),
  ]);
  return { spent: Math.round((ask + content + other) * 10_000) / 10_000, cap };
}
