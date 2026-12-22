import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { signupEventFor } from "@/lib/signup-event";
import { SIGNUP_PRODUCT_COOKIE } from "@/lib/signup-product";
import { WELCOME_DONE_COOKIE, WELCOME_NEXT_COOKIE } from "@/lib/welcome";
import { WelcomeStep } from "@/components/auth/WelcomeStep";

export const metadata: Metadata = { title: "Welcome", robots: { index: false, follow: false } };

// Shown once to a new account, on its first page load in the app (lib/welcome.ts). It sends the sign-up
// conversion from here, a public page, because the analytics and advertising tags never load in the app. So it
// shows nothing about the person, their clients or their data.
export default async function WelcomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/sign-in");

  // Nothing to report (already sent, an old account, or someone joining a team): straight on to the app.
  const jar = await cookies();
  const event = await signupEventFor(user, {
    productCookie: jar.get(SIGNUP_PRODUCT_COOKIE)?.value,
    welcomeNext: jar.get(WELCOME_NEXT_COOKIE)?.value,
    welcomeDone: jar.has(WELCOME_DONE_COOKIE),
  });
  if (!event) redirect("/auth/continue");

  return <WelcomeStep {...event} />;
}
