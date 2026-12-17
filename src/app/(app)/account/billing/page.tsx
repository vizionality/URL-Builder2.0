import type { Metadata } from "next";
import { Suspense } from "react";
import { BillingClient } from "@/components/billing/BillingClient";

export const metadata: Metadata = { title: "Billing" };

// The account's VizionIQ plan and payments (lib/billing.ts). A locked
// account's pages all lead here.
export default function BillingPage() {
  return (
    <Suspense>
      <BillingClient />
    </Suspense>
  );
}
