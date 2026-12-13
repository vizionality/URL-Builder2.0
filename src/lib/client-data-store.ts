// A client's saved builder data (client_data: bulk projects, UTM options, ...)
// as stored, for server reads outside /api/client-data. Server-only.
import { createAdminClient } from "@/lib/supabase/admin";

// The stored value of one key, or null when the client has none. The browser
// saves it, so callers read it defensively.
export async function readClientData(ownerId: string, slug: string, key: string): Promise<unknown> {
  const { data, error } = await createAdminClient()
    .from("client_data")
    .select("value")
    .eq("user_id", ownerId)
    .eq("client_slug", slug)
    .eq("key", key)
    .maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}
