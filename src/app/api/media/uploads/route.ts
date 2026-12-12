import { NextRequest, NextResponse } from "next/server";
import { forbidUnless, getAppUser } from "@/lib/team";
import { clientParam, getClientBySlug } from "@/lib/clients";
import { rateLimit } from "@/lib/rate-limit";
import { MAX_FILES_PER_UPLOAD, MAX_UPLOADS_PER_CLIENT, uploadProblem, type UploadType } from "@/lib/media-library";
import { MediaSetupError, countUploads, signUploads, uploadPaths } from "@/lib/media-store";

// Step one of an upload to the Media Library: the server picks where each
// image and its thumbnail go (the client's own folder in the private bucket)
// and returns one-time signed upload URLs for exactly those paths. The browser
// uploads the files with them, then saves the images with POST /api/media/assets.
// Analysts and admins.
export async function POST(req: NextRequest) {
  // Only the page's own JSON requests.
  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) {
    return NextResponse.json({ error: "Invalid request." }, { status: 415 });
  }
  const me = await getAppUser();
  if (!me) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const denied = forbidUnless(me, "analyst");
  if (denied) return denied;
  const client = await getClientBySlug(me.id, clientParam(req)).catch(() => null);
  if (!client) return NextResponse.json({ error: "Client not found." }, { status: 404 });

  const limit = rateLimit(`media-upload:${me.sessionUserId}`, 20, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many uploads at once. Wait a minute and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const body = await req.json().catch(() => null);
  const files: unknown[] | null = Array.isArray(body?.files) ? body.files : null;
  if (!files || !files.length || files.length > MAX_FILES_PER_UPLOAD) {
    return NextResponse.json({ error: `Pick 1 to ${MAX_FILES_PER_UPLOAD} images at a time.` }, { status: 400 });
  }
  const types: UploadType[] = [];
  for (const f of files) {
    const file = (f ?? {}) as { type?: unknown; size?: unknown };
    const problem = uploadProblem({ type: String(file.type ?? ""), size: Number(file.size) });
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    types.push(file.type as UploadType);
  }

  try {
    const count = await countUploads(me.id, client.id);
    if (count + types.length > MAX_UPLOADS_PER_CLIENT) {
      return NextResponse.json(
        { error: `A client can have up to ${MAX_UPLOADS_PER_CLIENT.toLocaleString("en-US")} uploaded images (${count.toLocaleString("en-US")} now). Delete some first.` },
        { status: 400 }
      );
    }
    const planned = types.map((type) => {
      const id = crypto.randomUUID();
      return { id, ...uploadPaths(me.id, client.id, id, type) };
    });
    const signed = await signUploads(planned.flatMap((u) => [u.file, u.thumb]));
    const tokens = new Map(signed.map((s) => [s.path, s.token]));
    return NextResponse.json({
      uploads: planned.map((u) => ({
        id: u.id,
        file: { path: u.file, token: tokens.get(u.file) },
        thumb: { path: u.thumb, token: tokens.get(u.thumb) },
      })),
    });
  } catch (e) {
    if (e instanceof MediaSetupError) return NextResponse.json({ error: e.message, code: "setup" }, { status: 500 });
    throw e;
  }
}
