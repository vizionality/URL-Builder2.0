import { describe, expect, it } from "vitest";
import {
  anchorOf,
  baseVersionFor,
  MAX_COMMENTS,
  MAX_COMMENT_BYTES,
  changeCount,
  clientPlan,
  commentBytes,
  commentFits,
  contextOf,
  decisionNeedsNote,
  decisionProblem,
  diffLists,
  diffPlans,
  locateTarget,
  needsTeam,
  parseTarget,
  planAttentionKind,
  planAttentionTotal,
  publicComment,
  sendProblem,
  sendStatusProblem,
  setLineText,
  statusAfterSend,
  threadsOf,
  waitingAfterDelete,
  type ReviewComment,
} from "@/lib/campaign-plan-review";
import { cleanPlan, type Plan } from "@/lib/campaign-plans";

function samplePlan(): Plan {
  return cleanPlan({
    title: "Tax Free Week 2026",
    startDate: "2026-07-20",
    endDate: "2026-08-10",
    summary: "Three campaigns for the sale.",
    objectives: [{ id: "o1", text: "Book 40 consultations" }],
    measurement: "Leads in GA4.",
    checklistTitle: "Before launch",
    checklist: [{ id: "k1", text: "Check the landing page" }],
    internalNotes: "Margin is thin",
    brief: "Write it like last year",
    examplePlanId: "7d2c6a0e-1b5f-4c3a-9e2d-1f0a2b3c4d5e",
    campaigns: [
      {
        id: "c1",
        platform: "google",
        type: "search",
        name: "Doors search",
        budget: 25,
        negatives: [{ id: "n1", text: "free", match: "broad" }],
        assets: [
          { id: "s1", kind: "sitelink", text: "Free estimate", detail: "Book online\nNo obligation", url: "https://example.com/estimate" },
          { id: "s2", kind: "snippet", text: "Types", detail: "Garage doors\nOpeners\nSprings" },
        ],
        groups: [
          {
            id: "g1",
            name: "Doors",
            keywords: [
              { id: "w1", text: "garage doors", match: "exact" },
              { id: "w2", text: "garage door installation", match: "phrase" },
            ],
            ads: [
              {
                id: "a1",
                fields: {
                  headlines: [
                    { id: "h1", text: "Garage Doors on Sale" },
                    { id: "h2", text: "Tax Free Week Savings" },
                  ],
                  descriptions: [{ id: "d1", text: "Save on new garage doors this week only." }],
                },
              },
            ],
          },
        ],
      },
      {
        id: "c2",
        platform: "google",
        type: "pmax",
        name: "Doors PMax",
        groups: [
          {
            id: "g2",
            name: "All doors",
            searchThemes: [{ id: "t1", text: "garage door company" }],
            images: [{ id: "i1", text: "hero.jpg" }],
            picks: [{ id: "p1", ref: "g:1234567890:555", name: "Summer porch", why: "Bright July light" }],
            ads: [{ id: "a2", fields: { businessName: [{ id: "b1", text: "Acme Doors" }] } }],
          },
        ],
      },
    ],
  });
}

describe("targets", () => {
  it("reads sections and items, and nothing else", () => {
    expect(parseTarget("summary")).toEqual({ kind: "summary" });
    expect(parseTarget("line:h1")).toEqual({ kind: "line", id: "h1" });
    expect(parseTarget("campaign:c1")).toEqual({ kind: "campaign", id: "c1" });
    for (const bad of ["", "line:", "line:bad id", "foo:c1", "summary:x", 5, null]) expect(parseTarget(bad)).toBeNull();
  });

  it("names the element the plan page shows", () => {
    expect(anchorOf("plan")).toBe("plan-top");
    expect(anchorOf("budget")).toBe("plan-budget");
    expect(anchorOf("line:h1")).toBe("pl-h1");
    expect(anchorOf("ad:a1")).toBe("pa-a1");
    expect(anchorOf("group:g1")).toBe("pg-g1");
    expect(anchorOf("campaign:c1")).toBe("pc-c1");
    expect(anchorOf("nonsense")).toBe("plan-top");
  });
});

describe("locateTarget", () => {
  const plan = samplePlan();

  it("finds sections, and not empty ones", () => {
    expect(locateTarget(plan, "plan")?.path).toEqual(["The whole plan"]);
    expect(locateTarget(plan, "summary")?.quote).toBe("Three campaigns for the sale.");
    expect(locateTarget(plan, "checklist")?.path).toEqual(["Before launch"]);
    expect(locateTarget(cleanPlan({ ...plan, summary: "" }), "summary")).toBeNull();
    expect(locateTarget(cleanPlan({ ...plan, campaigns: [] }), "budget")).toBeNull();
  });

  it("names an ad's line with its platform limit", () => {
    const h = locateTarget(plan, "line:h2");
    expect(h).toEqual({
      path: ["Doors search", "Ad group 1: Doors", "Ad 1", "Headline 2"],
      quote: "Tax Free Week Savings",
      suggest: { chars: 30, recommended: undefined },
    });
    expect(contextOf(h!)).toBe("Doors search > Ad group 1: Doors > Ad 1 > Headline 2");
    // One line a field: no number.
    expect(locateTarget(plan, "line:b1")?.path).toEqual(["Doors PMax", "Asset group 1: All doors", "Asset group text", "Business name"]);
  });

  it("quotes keywords in the paste format and keeps their limit", () => {
    expect(locateTarget(plan, "line:w1")).toEqual({
      path: ["Doors search", "Ad group 1: Doors", "Keywords"],
      quote: "[garage doors]",
      suggest: { chars: 80, keyword: true },
    });
    expect(locateTarget(plan, "line:n1")?.path).toEqual(["Doors search", "Negative keywords (campaign)"]);
  });

  it("lets sitelinks take new wording but not snippets or images", () => {
    expect(locateTarget(plan, "line:s1")?.suggest).toEqual({ chars: 25 });
    const snippet = locateTarget(plan, "line:s2");
    expect(snippet?.suggest).toBeNull();
    expect(snippet?.quote).toContain("Openers");
    expect(locateTarget(plan, "line:i1")).toEqual({ path: ["Doors PMax", "Asset group 1: All doors", "Image 1"], quote: "hero.jpg", suggest: null });
    expect(locateTarget(plan, "line:p1")).toEqual({ path: ["Doors PMax", "Asset group 1: All doors", "Picked image 1"], quote: "Summer porch", suggest: null });
    expect(locateTarget(plan, "line:t1")?.suggest).toEqual({ chars: null });
    expect(locateTarget(plan, "line:o1")?.path).toEqual(["Objectives", "Objective 1"]);
    expect(locateTarget(plan, "line:k1")?.path).toEqual(["Before launch", "Item 1"]);
  });

  it("finds campaigns, groups and ads, and nothing that's gone", () => {
    expect(locateTarget(plan, "campaign:c2")?.path).toEqual(["Doors PMax"]);
    expect(locateTarget(plan, "group:g1")?.path).toEqual(["Doors search", "Ad group 1: Doors"]);
    expect(locateTarget(plan, "ad:a1")?.path).toEqual(["Doors search", "Ad group 1: Doors", "Ad 1"]);
    expect(locateTarget(plan, "line:zzz")).toBeNull();
    expect(locateTarget(plan, "group:a1")).toBeNull();
  });
});

describe("setLineText", () => {
  const plan = samplePlan();

  it("replaces a line and keeps its id", () => {
    const r = setLineText(plan, "h2", "  Tax Free Week Deals ");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const lines = r.plan.campaigns[0].groups[0].ads[0].fields.headlines;
    expect(lines).toEqual([
      { id: "h1", text: "Garage Doors on Sale" },
      { id: "h2", text: "Tax Free Week Deals" },
    ]);
    // The original is untouched.
    expect(plan.campaigns[0].groups[0].ads[0].fields.headlines?.[1].text).toBe("Tax Free Week Savings");
  });

  it("keeps a keyword's match type unless the wording gives one", () => {
    const plain = setLineText(plan, "w1", "garage door repair");
    expect(plain.ok && plain.plan.campaigns[0].groups[0].keywords[0]).toEqual({ id: "w1", text: "garage door repair", match: "exact" });
    const phrase = setLineText(plan, "w1", '"garage door repair"');
    expect(phrase.ok && phrase.plan.campaigns[0].groups[0].keywords[0].match).toBe("phrase");
    const broad = setLineText(plan, "w2", "[new garage doors]");
    expect(broad.ok && broad.plan.campaigns[0].groups[0].keywords[1]).toEqual({ id: "w2", text: "new garage doors", match: "exact" });
    expect(setLineText(plan, "w1", "[]")).toEqual({ ok: false, error: "The new wording is empty." });
  });

  it("sets sitelink text, objectives and checklist items", () => {
    const r = setLineText(plan, "s1", "Free quote");
    expect(r.ok && r.plan.campaigns[0].assets[0].text).toBe("Free quote");
    expect(r.ok && r.plan.campaigns[0].assets[0].detail).toBe("Book online\nNo obligation");
    const o = setLineText(plan, "o1", "Book 50 consultations");
    expect(o.ok && o.plan.objectives[0].text).toBe("Book 50 consultations");
    const k = setLineText(plan, "k1", "Test the form");
    expect(k.ok && k.plan.checklist[0].text).toBe("Test the form");
  });

  it("refuses images, snippets, missing lines and empty wording", () => {
    expect(setLineText(plan, "i1", "new.jpg")).toEqual({ ok: false, error: "This part takes comments, not new wording." });
    expect(setLineText(plan, "p1", "Another image")).toEqual({ ok: false, error: "This part takes comments, not new wording." });
    expect(setLineText(plan, "s2", "Brands")).toEqual({ ok: false, error: "This part takes comments, not new wording." });
    expect(setLineText(plan, "nope", "x")).toEqual({ ok: false, error: "That line isn't in the plan any more." });
    expect(setLineText(plan, "h1", "   ")).toEqual({ ok: false, error: "The new wording is empty." });
  });
});

describe("clientPlan", () => {
  it("leaves out the team's notes, the brief and the plan it followed", () => {
    const c = clientPlan(samplePlan());
    expect(c.internalNotes).toBe("");
    expect(c.brief).toBe("");
    expect(c.examplePlanId).toBeNull();
    expect(c.summary).toBe("Three campaigns for the sale.");
    expect(c.campaigns).toHaveLength(2);
  });
});

describe("diffLists", () => {
  it("pairs a changed line and keeps the rest", () => {
    expect(diffLists(["a", "b", "c"], ["a", "b", "c"])).toEqual([]);
    expect(diffLists(["a", "b", "c"], ["a", "B", "c"])).toEqual([{ kind: "changed", before: "b", after: "B" }]);
    expect(diffLists(["a", "b"], ["a", "b", "c"])).toEqual([{ kind: "added", before: "", after: "c" }]);
    expect(diffLists(["a", "b", "c"], ["a", "c"])).toEqual([{ kind: "removed", before: "b", after: "" }]);
    expect(diffLists([], ["x"])).toEqual([{ kind: "added", before: "", after: "x" }]);
    expect(diffLists(["x", "y"], ["z"])).toEqual([
      { kind: "changed", before: "x", after: "z" },
      { kind: "removed", before: "y", after: "" },
    ]);
  });
});

describe("diffPlans", () => {
  const a = samplePlan();

  it("finds nothing between a plan and itself", () => {
    expect(diffPlans(a, a)).toEqual({ changes: [], more: 0 });
  });

  it("says where each change is", () => {
    const set = setLineText(a, "h2", "Tax Free Week Deals");
    if (!set.ok) throw new Error(set.error);
    const b = cleanPlan({
      ...set.plan,
      summary: "Two campaigns for the sale.",
      campaigns: [{ ...set.plan.campaigns[0], budget: 30 }],
    });
    const diff = diffPlans(a, b);
    expect(diff.changes).toEqual([
      { kind: "changed", path: [], what: "Executive summary", before: "Three campaigns for the sale.", after: "Two campaigns for the sale." },
      { kind: "changed", path: ["Doors search"], what: "Budget", before: "$25 a day", after: "$30 a day" },
      { kind: "changed", path: ["Doors search", "Ad group 1: Doors", "Ad 1"], what: "Headline", before: "Tax Free Week Savings", after: "Tax Free Week Deals" },
      { kind: "removed", path: [], what: "Campaign", before: "Doors PMax (Google Ads: Performance Max)", after: "" },
    ]);
    expect(changeCount(diff)).toBe(4);
  });

  it("lists added campaigns, groups, ads and keywords", () => {
    const c1 = a.campaigns[0];
    const b = cleanPlan({
      ...a,
      campaigns: [
        {
          ...c1,
          groups: [
            { ...c1.groups[0], keywords: [...c1.groups[0].keywords, { id: "w3", text: "door springs", match: "broad" }], ads: [...c1.groups[0].ads, { id: "a9" }] },
            { id: "g9", name: "Openers" },
          ],
        },
        a.campaigns[1],
        { id: "c9", platform: "meta", type: "leads", name: "Doors leads" },
      ],
    });
    expect(diffPlans(a, b).changes).toEqual([
      { kind: "added", path: ["Doors search", "Ad group 1: Doors"], what: "Keyword", before: "", after: "door springs" },
      { kind: "added", path: ["Doors search", "Ad group 1: Doors"], what: "Ad", before: "", after: "Ad 2" },
      { kind: "added", path: ["Doors search"], what: "Ad group", before: "", after: "Ad group 2: Openers" },
      { kind: "added", path: [], what: "Campaign", before: "", after: "Doors leads (Meta: Leads)" },
    ]);
  });

  it("lists images Claude picked, swapped or removed by name", () => {
    const c2 = a.campaigns[1];
    const b = cleanPlan({
      ...a,
      campaigns: [a.campaigns[0], { ...c2, groups: [{ ...c2.groups[0], picks: [{ id: "p2", ref: "u:0b6c3f6e-1a2b-4c3d-8e4f-5a6b7c8d9e01", name: "Spring patio" }] }] }],
    });
    expect(diffPlans(a, b).changes).toEqual([
      { kind: "changed", path: ["Doors PMax", "Asset group 1: All doors"], what: "Picked image", before: "Summer porch", after: "Spring patio" },
    ]);
  });

  it("stops at the cap and counts the rest", () => {
    const b = cleanPlan({ ...a, objectives: Array.from({ length: 30 }, (_, i) => `Objective ${i}`) });
    const diff = diffPlans(a, b, 10);
    expect(diff.changes).toHaveLength(10);
    expect(changeCount(diff)).toBe(30);
  });
});

describe("versions and decisions", () => {
  it("sends a final version only after an approval", () => {
    expect(sendProblem("review", "draft", null, 0)).toBeNull();
    expect(sendProblem("final", "with_client", null, 2)).toMatch(/once the client has approved/);
    expect(sendProblem("final", "approved", 2, 2)).toBeNull();
    expect(sendProblem("final", "live", 2, 3)).toBeNull();
    expect(sendProblem("review", "draft", null, 100)).toMatch(/up to 100 versions/);
    expect(statusAfterSend("review", "approved")).toBe("with_client");
    expect(statusAfterSend("final", "live")).toBe("live");
  });

  it("doesn't send from a page that read the plan before the client decided", () => {
    const withClient = { status: "with_client" as const, decision: null, decidedVersion: null, sentVersion: 2 };
    // As the page read it: nothing to say.
    expect(sendStatusProblem("with_client", withClient)).toBeNull();
    expect(sendStatusProblem("approved", { status: "approved", decision: "approved", decidedVersion: 2, sentVersion: 2 })).toBeNull();
    // The client approved, or asked for changes, while the page was open.
    expect(sendStatusProblem("with_client", { status: "approved", decision: "approved", decidedVersion: 2, sentVersion: 2 })).toMatch(
      /^The client approved version 2 while you had this page open/
    );
    expect(sendStatusProblem("with_client", { status: "changes_requested", decision: "changes_requested", decidedVersion: 2, sentVersion: 2 })).toMatch(
      /^The client asked for changes to version 2 while you had this page open/
    );
    // Someone else moved it (by hand, or sent another version).
    expect(sendStatusProblem("approved", withClient)).toMatch(/^This plan moved to With client while you had this page open/);
    expect(sendStatusProblem("with_client", { status: "approved", decision: null, decidedVersion: null, sentVersion: 2 })).toMatch(
      /^This plan moved to Approved/
    );
    // A decision on an older version, then a status set by hand, reads as a move.
    expect(sendStatusProblem("draft", { status: "approved", decision: "approved", decidedVersion: 1, sentVersion: 2 })).toMatch(/^This plan moved to Approved/);
  });

  it("compares a version with the one before, or a final one with the approved one", () => {
    expect(baseVersionFor("review", 1, null)).toBeNull();
    expect(baseVersionFor("review", 3, 1)).toBe(2);
    expect(baseVersionFor("final", 4, 2)).toBe(2);
    expect(baseVersionFor("final", 3, null)).toBe(2);
  });

  it("takes a decision only on the latest version to review while it's with the client", () => {
    const state = { status: "with_client" as const, sentVersion: 2, latestKind: "review" as const };
    expect(decisionProblem(state, 2)).toBeNull();
    expect(decisionProblem(state, 1)).toMatch(/newer version/);
    expect(decisionProblem({ ...state, latestKind: "final" }, 2)).toMatch(/final version/);
    expect(decisionProblem({ ...state, status: "draft" }, 2)).toMatch(/taken this plan back/);
    expect(decisionProblem({ status: "draft", sentVersion: null, latestKind: null }, 1)).toMatch(/hasn't been sent/);
  });

  it("needs a note to ask for changes without open comments", () => {
    expect(decisionNeedsNote("changes_requested", 0)).toBe(true);
    expect(decisionNeedsNote("changes_requested", 2)).toBe(false);
    expect(decisionNeedsNote("approved", 0)).toBe(false);
  });
});

describe("threads and attention", () => {
  const comment = (over: Partial<ReviewComment>): ReviewComment => ({
    id: "x",
    parentId: null,
    version: 1,
    target: "plan",
    context: "",
    quote: "",
    body: "Hi",
    suggestion: null,
    authorKind: "client",
    authorName: "Jane",
    createdAt: "2026-07-01T10:00:00Z",
    resolvedAt: null,
    appliedAt: null,
    resolvedBy: null,
    appliedBy: null,
    needsTeam: true,
    ...over,
  });

  it("groups replies under their comment, oldest first", () => {
    const threads = threadsOf([
      comment({ id: "r2", parentId: "b", createdAt: "2026-07-01T12:00:00Z", authorKind: "team" }),
      comment({ id: "b", createdAt: "2026-07-01T11:00:00Z" }),
      comment({ id: "a", createdAt: "2026-07-01T09:00:00Z", resolvedAt: "2026-07-02T00:00:00Z" }),
      comment({ id: "r1", parentId: "b", createdAt: "2026-07-01T11:30:00Z" }),
    ]);
    expect(threads.map((t) => [t.root.id, t.replies.map((r) => r.id)])).toEqual([
      ["a", []],
      ["b", ["r1", "r2"]],
    ]);
    expect(threads.map(needsTeam)).toEqual([false, true]);
  });

  it("hides the team's names from the review page", () => {
    const c = publicComment(comment({ resolvedBy: "sam@agency.test", appliedBy: "sam@agency.test", resolvedAt: "2026-07-02T00:00:00Z" }));
    expect(c.resolvedBy).toBeNull();
    expect(c.appliedBy).toBeNull();
    expect(c.resolvedAt).toBe("2026-07-02T00:00:00Z");
    // A team member known only by their email shows as "The team"; a name stays.
    expect(publicComment(comment({ authorKind: "team", authorName: "sam@agency.test" })).authorName).toBe("The team");
    expect(publicComment(comment({ authorKind: "team", authorName: "Sam Lee" })).authorName).toBe("Sam Lee");
    expect(publicComment(comment({ authorKind: "client", authorName: "Jo" })).authorName).toBe("Jo");
  });

  it("asks the sender to make changes, or to set up an approved plan", () => {
    expect(planAttentionKind({ status: "changes_requested", decision: "changes_requested" })).toBe("changes");
    expect(planAttentionKind({ status: "approved", decision: "approved" })).toBe("approved");
    // Approved by hand: the team already knows.
    expect(planAttentionKind({ status: "approved", decision: null })).toBeNull();
    expect(planAttentionKind({ status: "live", decision: "approved" })).toBeNull();
    expect(planAttentionTotal({ changes: 1, approved: 2, comments: 3, reminders: 4 })).toBe(10);
  });

  it("settles whether a thread waits for the team once a reply is deleted", () => {
    const root = comment({ id: "a", createdAt: "2026-07-01T09:00:00Z", needsTeam: true });
    const answer = comment({ id: "r1", parentId: "a", authorKind: "team", needsTeam: false, createdAt: "2026-07-01T10:00:00Z" });
    const spam = comment({ id: "r2", parentId: "a", createdAt: "2026-07-01T11:00:00Z" });
    // The client's last reply deleted: the team's answer is the latest, so nothing waits.
    expect(waitingAfterDelete(root, [answer], spam)).toBe(false);
    // The team's only answer deleted: the client's question waits again.
    expect(waitingAfterDelete({ ...root, needsTeam: false }, [], answer)).toBe(true);
    // Already as it should be: no change.
    expect(waitingAfterDelete({ ...root, needsTeam: false }, [answer], spam)).toBeNull();
    // A reply that wasn't the latest leaves the thread as it is.
    expect(waitingAfterDelete({ ...root, needsTeam: false }, [spam], answer)).toBeNull();
    // A resolved thread never waits.
    expect(waitingAfterDelete({ ...root, resolvedAt: "2026-07-02T00:00:00Z", needsTeam: false }, [], answer)).toBeNull();
    // The list may still hold the deleted reply.
    expect(waitingAfterDelete(root, [answer, spam], spam)).toBe(false);
  });
});

describe("comment limits", () => {
  const text = { context: "Search ad", quote: "Old headline", body: "Shorter?", suggestion: null, authorName: "Jo" };

  it("counts a comment's text in UTF-8 bytes as a response carries it", () => {
    const base = commentBytes(text);
    expect(base).toBe(new TextEncoder().encode(JSON.stringify(["Search ad", "Old headline", "Shorter?", "", "Jo"])).length);
    // An emoji takes 4 bytes, a quote mark 2 once escaped.
    expect(commentBytes({ ...text, body: "Shorter?\u{1F600}" })).toBe(base + 4);
    expect(commentBytes({ ...text, body: 'Shorter?"' })).toBe(base + 2);
    expect(commentBytes({ ...text, suggestion: "New" })).toBe(base + 3);
  });

  it("takes a comment while the plan has room in count and in text", () => {
    const one = commentBytes(text);
    expect(commentFits({ count: 0, bytes: 0 }, text)).toBe(true);
    expect(commentFits({ count: MAX_COMMENTS - 1, bytes: 0 }, text)).toBe(true);
    expect(commentFits({ count: MAX_COMMENTS, bytes: 0 }, text)).toBe(false);
    expect(commentFits({ count: 10, bytes: MAX_COMMENT_BYTES - one }, text)).toBe(true);
    expect(commentFits({ count: 10, bytes: MAX_COMMENT_BYTES - one + 1 }, text)).toBe(false);
  });
});
