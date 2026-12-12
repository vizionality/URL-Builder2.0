import { MediaLibrary } from "@/components/media/MediaLibrary";

// ?select=1 opens in select mode, to pick images for an Impact Test.
export default async function MediaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { select } = await searchParams;
  return <MediaLibrary selectToCompare={select === "1"} />;
}
