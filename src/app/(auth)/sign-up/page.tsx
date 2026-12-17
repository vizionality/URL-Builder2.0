import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth/AuthForm";

// Kept out of search by robots.txt; the title and description are for the browser tab and shared links.
export const metadata: Metadata = { title: "Start your free trial", description: "Create a VizionIQ account: the full reporting free for 30 days, then the GA4 dashboard and the UTM Builder stay free." };

export default function SignUpPage() {
  return (
    <Suspense>
      <AuthForm mode="sign-up" />
    </Suspense>
  );
}
