// What the welcome page reports about a new account, or null when there is nothing to report. Server-only.
//
// Null for an account already reported, one older than the welcome window, and one made to join a team: that person
// was invited, and has no trial or plan of their own. No names, emails or client data ever go in it.
import { createAdminClient } from "@/lib/supabase/admin";
import { getPlanInfo } from "@/lib/google-accounts";
import { signupProduct, type SignupProduct } from "@/lib/signup-product";
import { startsAsTrial } from "@/lib/trial";
import { newAccount } from "@/lib/welcome";

export type SignupEvent = { method: string; userId: string; product: SignupProduct; trial: boolean };

type NewUser = {
  id: string;
  email?: string;
  created_at: string;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
};

type Browser = { productCookie?: string; welcomeNext?: string; welcomeDone: boolean };

// Invited before the account existed, whether or not they have accepted yet.
async function invitedToTeam(user: NewUser): Promise<boolean> {
  if (!user.email) return false;
  const { data, error } = await createAdminClient()
    .from("team_members")
    .select("id")
    .eq("email", user.email.toLowerCase())
    .lte("invited_at", user.created_at)
    .limit(1);
  // A failed read still reports the account: better than losing a real sign-up.
  if (error) console.error("Couldn't check a new account for a team invite:", error.message);
  return Boolean(data?.length);
}

async function onTrial(user: NewUser, now: number): Promise<boolean> {
  try {
    const { trial } = await getPlanInfo(user.id, user.created_at, now);
    return Boolean(trial && !trial.expired);
  } catch {
    return startsAsTrial(user.created_at);
  }
}

export async function signupEventFor(user: NewUser, browser: Browser, now = Date.now()): Promise<SignupEvent | null> {
  if (user.user_metadata?.signup_tracked || browser.welcomeDone) return null;
  if (!newAccount(user.created_at, now)) return null;
  if (browser.welcomeNext?.startsWith("/invite/")) return null;
  const [invited, trial] = await Promise.all([invitedToTeam(user), onTrial(user, now)]);
  if (invited) return null;
  return {
    method: typeof user.app_metadata?.provider === "string" ? user.app_metadata.provider : "email",
    userId: user.id,
    product: signupProduct(user.user_metadata?.signup_product, browser.productCookie),
    trial,
  };
}
