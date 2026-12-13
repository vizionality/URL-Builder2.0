import { redirect } from "next/navigation";

// Campaign Sessions became Campaign Performance; keeps older links working.
export default async function OldCampaignSessionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ client: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { client } = await params;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    for (const one of Array.isArray(v) ? v : v == null ? [] : [v]) qs.append(k, one);
  }
  const query = qs.toString();
  redirect(`/c/${encodeURIComponent(client)}/campaign-performance${query ? `?${query}` : ""}`);
}
