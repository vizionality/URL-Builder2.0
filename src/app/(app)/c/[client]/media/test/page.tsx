import { redirect } from "next/navigation";

// Impact tests moved to /c/<client>/impact-test; keeps older links working.
export default async function OldImpactTestPage({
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
  redirect(`/c/${encodeURIComponent(client)}/impact-test${query ? `?${query}` : ""}`);
}
