import { redirect } from "next/navigation";

// The Screener is parked (docs/backlog.md): old links open the Dashboard. Its
// page stays in components/screener/ScreenerReport.tsx.
export default async function ScreenerPage({ params }: { params: Promise<{ client: string }> }) {
  const { client } = await params;
  redirect(`/c/${encodeURIComponent(client)}/dashboard`);
}
