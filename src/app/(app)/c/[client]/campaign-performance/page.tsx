import { redirect } from "next/navigation";

// Campaign Performance (once Campaign Sessions) was removed on Dec 17, 2026;
// older links open the client's Dashboard.
export default async function RemovedCampaignPage({ params }: { params: Promise<{ client: string }> }) {
  const { client } = await params;
  redirect(`/c/${encodeURIComponent(client)}/dashboard`);
}
