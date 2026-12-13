// One monthly AI budget per account (AI_MONTHLY_BUDGET_USD, default $20),
// shared by Ask AI, Content, Campaign Creator's suggestions, report summaries
// and Campaign Plans. Server-only.
import { AiSetupError, spendSince } from "@/lib/ai-answers-store";
import { AiUsageSetupError, usageSpendSince } from "@/lib/ai-usage-store";
import { ContentSetupError, contentSpendSince } from "@/lib/content-store";
import { monthlyBudget, monthStartIso } from "@/lib/explain";

// What the account's AI calls cost this month, and the cap. A feature whose
// table isn't set up yet has spent nothing.
export async function aiMonthUsage(ownerId: string, now = new Date()): Promise<{ spent: number; cap: number }> {
  const cap = monthlyBudget(process.env.AI_MONTHLY_BUDGET_USD);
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
