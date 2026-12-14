import { NextResponse } from "next/server";
import { contentContext } from "@/lib/content-api";
import { recordActivity } from "@/lib/activity-store";
import { atLeast } from "@/lib/roles";
import { hashPassword, newToken } from "@/lib/portal";
import { LINK_PASSWORD_MAX, LINK_PASSWORD_MIN, cleanNote, clientPlan, isVersionKind, sendProblem, statusAfterSend } from "@/lib/campaign-plan-review";
import { CampaignPlansSetupError, addPlanEvent, getPlan, markPlanSent } from "@/lib/campaign-plan-store";
import {
  activeLink,
  createLink,
  deleteVersion,
  getVersion,
  insertVersion,
  latestVersionNumber,
  listComments,
  listVersions,
  publicLink,
  revokeLinks,
  setLinkPassword,
} from "@/lib/campaign-plan-review-store";

export const maxDuration = 60;

const noStore = { headers: { "cache-control": "no-store" } };

// A plan's client review: its review link (the link itself for analysts and
// admins only: anyone with it can read the plan), the versions sent and the
// comments. `version` gives one version as the client saw it. Any team
// member who can see the client; not on shared links.
export async function GET(req: Request) {
  const ctx = await contentContext(req, "read");
  if ("error" in ctx) return ctx.error;
  const { me, client } = ctx;
  const params = new URL(req.url).searchParams;
  try {
    const rec = await getPlan(me.id, client.id, params.get("id") ?? "", me.sessionUserId);
    if (!rec) return gone();
    const version = params.get("version");
    if (version !== null) {
      const v = await getVersion(me.id, rec.id, Number(version));
      if (!v) return NextResponse.json({ error: "That version isn't there." }, { status: 404 });
      return NextResponse.json({ version: v }, noStore);
    }
    const [link, versions, comments] = await Promise.all([activeLink(me.id, rec.id), listVersions(me.id, rec.id), listComments(me.id, rec.id)]);
    const canShare = atLeast(me.role, "analyst");
    return NextResponse.json(
      {
        plan: rec,
        link: link ? { ...publicLink(link), token: canShare ? link.token : "" } : null,
        versions,
        comments,
      },
      noStore
    );
  } catch (err) {
    return failure(err, "load the review");
  }
}

// Analysts and admins, JSON only. `action`:
// - send: saves the plan as it is now as the next version (`kind` review, or
//   final once the client approved) with an optional `note` to the client,
//   and makes a review link if there's none (`password` optional).
// - link: a new link (`reset`, the old one stops working) and/or its
//   password (`password`: text sets it, null removes it).
// - unlink: turns the link off.
export async function POST(req: Request) {
  const ctx = await contentContext(req, "write");
  if ("error" in ctx) return ctx.error;
  const { me, client, body } = ctx;
  if (typeof body.id !== "string") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const by = me.email || null;
  const actor = { id: me.sessionUserId, email: by };
  const password = body.password === null ? null : typeof body.password === "string" ? body.password : undefined;
  if (typeof password === "string" && password.length < LINK_PASSWORD_MIN) {
    return NextResponse.json({ error: `Use a password of at least ${LINK_PASSWORD_MIN} characters.` }, { status: 400 });
  }
  if (typeof password === "string" && password.length > LINK_PASSWORD_MAX) {
    return NextResponse.json({ error: `Use a password of at most ${LINK_PASSWORD_MAX} characters.` }, { status: 400 });
  }
  try {
    if (body.action === "send") {
      const kind = isVersionKind(body.kind) ? body.kind : "review";
      const note = cleanNote(body.note) || null;
      // The version holds the plan as saved now: a save in between means
      // reading it again (and taking back the version saved for it).
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const rec = await getPlan(me.id, client.id, body.id, me.sessionUserId);
        if (!rec) return gone();
        const latest = await latestVersionNumber(me.id, rec.id);
        const problem = sendProblem(kind, rec.status, rec.approvedVersion, latest);
        if (problem) return NextResponse.json({ error: problem, plan: rec }, { status: 409 });
        const version = latest + 1;
        const saved = await insertVersion(me.id, rec.id, { version, kind, plan: clientPlan(rec.plan), note, by, byId: me.sessionUserId });
        if (!saved) continue;
        const sent = await markPlanSent(
          me.id,
          client.id,
          rec.id,
          { version, kind, status: statusAfterSend(kind, rec.status), by, byId: me.sessionUserId },
          rec.updatedAt
        );
        if (!sent) {
          await deleteVersion(me.id, rec.id, version);
          continue;
        }
        let link = await activeLink(me.id, rec.id);
        const madeLink = !link;
        link ??= await createLink(me.id, rec.id, { token: newToken(), passwordHash: password ? hashPassword(password) : null, by, byId: me.sessionUserId });
        await addPlanEvent(me.id, rec.id, { kind: kind === "final" ? "final" : "sent", fromStatus: rec.status, toStatus: sent.status, note, version }, actor);
        recordActivity(me, "plans.sent", { title: sent.title, version, final: kind === "final" }, client);
        if (madeLink) recordActivity(me, "plans.review_link", { title: sent.title, change: "created" }, client);
        return NextResponse.json({ plan: sent, link: publicLink(link), version: saved }, noStore);
      }
      return NextResponse.json({ error: "Others are saving this plan right now. Try again in a moment.", code: "busy" }, { status: 409 });
    }

    const rec = await getPlan(me.id, client.id, body.id, me.sessionUserId);
    if (!rec) return gone();

    if (body.action === "link") {
      if (rec.sentVersion === null) return NextResponse.json({ error: "Send the plan to the client first." }, { status: 409 });
      const current = await activeLink(me.id, rec.id);
      let link = current;
      let change: "created" | "new" | "password_set" | "password_removed" | null = null;
      if (body.reset === true || !current) {
        const hash = password === undefined ? (current?.passwordHash ?? null) : password ? hashPassword(password) : null;
        link = await createLink(me.id, rec.id, { token: newToken(), passwordHash: hash, by, byId: me.sessionUserId });
        change = current ? "new" : "created";
      } else if (password !== undefined) {
        link = await setLinkPassword(me.id, rec.id, password ? hashPassword(password) : null);
        change = password ? "password_set" : "password_removed";
      }
      if (!link) return NextResponse.json({ error: "Someone turned the link off just now. Make a new one." }, { status: 409 });
      if (change) {
        const notes = {
          created: "Made a review link.",
          new: "Made a new review link: the old one stopped working.",
          password_set: "Set a password on the review link.",
          password_removed: "Removed the review link's password.",
        };
        await addPlanEvent(me.id, rec.id, { kind: "link", note: notes[change] }, actor);
        recordActivity(me, "plans.review_link", { title: rec.title, change }, client);
      }
      return NextResponse.json({ link: publicLink(link) }, noStore);
    }

    if (body.action === "unlink") {
      if ((await revokeLinks(me.id, rec.id)) > 0) {
        await addPlanEvent(me.id, rec.id, { kind: "link", note: "Turned off the review link." }, actor);
        recordActivity(me, "plans.review_link", { title: rec.title, change: "revoked" }, client);
      }
      return NextResponse.json({ link: null }, noStore);
    }

    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  } catch (err) {
    return failure(err, "update the review");
  }
}

function gone(): NextResponse {
  return NextResponse.json({ error: "This plan was deleted.", code: "deleted" }, { status: 404 });
}

function failure(err: unknown, what: string): NextResponse {
  if (err instanceof CampaignPlansSetupError) return NextResponse.json({ error: err.message, code: "setup" }, { status: 503 });
  console.error(`Campaign plans: couldn't ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  return NextResponse.json({ error: `Couldn't ${what}. Try again.` }, { status: 500 });
}
