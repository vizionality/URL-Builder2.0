import { ImpactTest } from "@/components/media/ImpactTest";

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

// Impact Test: the saved tests with where each one stands, or one test
// (?items=, from the Media Library's Compare or a saved test). A new set of
// images starts the page afresh.
export default async function ImpactTestPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const p = await searchParams;
  const items = one(p.items);
  return <ImpactTest key={items ?? ""} items={items} start={one(p.start)} end={one(p.end)} test={one(p.test)} />;
}
