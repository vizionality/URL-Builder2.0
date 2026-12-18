import { describe, expect, it } from "vitest";
import {
  ACTIVITY_ACTIONS,
  ACTIVITY_GROUPS,
  activityCsvRows,
  activityCutoff,
  cleanDetails,
  containsPattern,
  describeActivity,
  googleAccess,
  groupByDay,
  groupOf,
  isActivityAction,
  listOf,
  parseActivityQuery,
  sameClients,
  toActivityEntry,
  type ActivityRow,
} from "@/lib/activity";

const names = new Map([
  ["acme", "Acme Co"],
  ["beta", "Beta Inc"],
]);
const say = (action: string, details: unknown, client: string | null = "Acme Co") => describeActivity(action, details, client, names);

describe("the catalog", () => {
  it("puts every action in a known group", () => {
    for (const a of ACTIVITY_ACTIONS) {
      expect(groupOf(a), a).not.toBeNull();
      expect(a).toMatch(/^[a-z]+\.[a-z0-9_]+$/);
      expect(a.length).toBeLessThanOrEqual(60);
    }
    expect(new Set(ACTIVITY_ACTIONS.map(groupOf))).toEqual(new Set(ACTIVITY_GROUPS.map((g) => g.id)));
  });

  it("knows its actions", () => {
    expect(isActivityAction("bots.filter_on")).toBe(true);
    expect(isActivityAction("bots.nope")).toBe(false);
    expect(isActivityAction("toString")).toBe(false);
    expect(groupOf("nope.thing")).toBeNull();
  });

  it("writes something for every action, even with no details", () => {
    for (const a of ACTIVITY_ACTIONS) {
      const text = say(a, {});
      expect(text.length, a).toBeGreaterThan(5);
      expect(text, a).not.toMatch(/undefined|null|NaN|\[object/);
      expect(say(a, "not an object"), a).toBe(text);
    }
    expect(say("weird.action", { x: 1 })).toBe("Made a change");
  });
});

describe("team sentences", () => {
  it("names the member, role and clients", () => {
    expect(say("team.invited", { member: "jo@example.com", role: "analyst", clients: ["acme", "beta"], canApprove: true }, null)).toBe(
      "Invited jo@example.com as Analyst for Acme Co and Beta Inc, able to approve content"
    );
    expect(say("team.invited", { member: "jo@example.com", role: "viewer", clients: null, canApprove: false }, null)).toBe(
      "Invited jo@example.com as Viewer for all clients"
    );
    expect(say("team.invited", { member: "jo@example.com", role: "viewer", clients: ["gone"], canApprove: false }, null)).toBe(
      "Invited jo@example.com as Viewer for gone"
    );
  });

  it("lists each change", () => {
    expect(
      say(
        "team.changed",
        {
          member: "jo@example.com",
          role: { from: "viewer", to: "analyst" },
          clients: { from: null, to: ["acme"] },
          canApprove: { from: false, to: true },
        },
        null
      )
    ).toBe("Changed access for jo@example.com: role from Viewer to Analyst; clients from all clients to Acme Co; can now approve content");
    expect(say("team.changed", { member: "jo@example.com", canApprove: { from: true, to: false } }, null)).toBe(
      "Changed access for jo@example.com: can no longer approve content"
    );
    expect(say("team.changed", { member: "jo@example.com", clients: { from: ["acme"], to: [] } }, null)).toBe(
      "Changed access for jo@example.com: clients from Acme Co to no clients"
    );
  });

  it("removes and joins", () => {
    expect(say("team.removed", { member: "jo@example.com", role: "admin", clients: null }, null)).toBe("Removed jo@example.com (Admin) from the team");
    expect(say("team.joined", { role: "analyst" }, null)).toBe("Joined the team as Analyst");
  });
});

describe("data source sentences", () => {
  it("connects and disconnects Google logins", () => {
    expect(say("sources.google_connected", { login: "g@example.com", again: false, access: ["analytics", "search_console", "ads"] }, null)).toBe(
      "Connected the Google login g@example.com, with access to Google Analytics, Search Console and Google Ads"
    );
    expect(say("sources.google_connected", { login: null, again: true, access: [] }, null)).toBe("Reconnected a Google login");
    expect(say("sources.google_disconnected", { login: "g@example.com" }, null)).toBe(
      "Disconnected the Google login g@example.com from every client and Google Ads account that used it"
    );
    expect(say("sources.google_disconnected", { login: null }, null)).toBe(
      "Disconnected a Google login from every client and Google Ads account that used it"
    );
    expect(say("sources.key_events_allowed", { login: "g@example.com" }, null)).toBe(
      "Allowed marking key events in Google Analytics with the Google login g@example.com"
    );
    expect(say("sources.key_events_allowed", { login: null }, null)).toBe(
      "Allowed marking key events in Google Analytics with a Google login"
    );
  });

  it("reads the scopes Google granted", () => {
    expect(
      googleAccess([
        "email",
        "https://www.googleapis.com/auth/adwords",
        "https://www.googleapis.com/auth/analytics.readonly",
        "https://www.googleapis.com/auth/analytics.edit",
      ])
    ).toEqual(["analytics", "ads"]);
    expect(googleAccess(["https://www.googleapis.com/auth/webmasters.readonly"])).toEqual(["search_console"]);
    expect(googleAccess([])).toEqual([]);
  });

  it("sets and changes the property and site", () => {
    expect(say("sources.ga4_property", { from: null, to: { id: "123", name: "Acme site" } })).toBe("Set the GA4 property to Acme site (123)");
    expect(say("sources.ga4_property", { from: { id: "1", name: null }, to: { id: "2", name: "New" } })).toBe(
      "Changed the GA4 property from 1 to New (2)"
    );
    expect(say("sources.gsc_site", { from: null, to: "sc-domain:acme.com" })).toBe("Set the Search Console site to sc-domain:acme.com");
    expect(say("sources.gsc_site", { from: "sc-domain:acme.com", to: null })).toBe("Removed the Search Console site sc-domain:acme.com");
    expect(say("sources.gsc_site", { from: "https://a.com/", to: "sc-domain:a.com" })).toBe(
      "Changed the Search Console site from https://a.com/ to sc-domain:a.com"
    );
  });

  it("links and unlinks Google Ads accounts", () => {
    const a = { id: "1234567890", name: "Acme Search" };
    const b = { id: "1112223333", name: null };
    expect(say("sources.ads_accounts", { login: "g@example.com", added: [a], removed: [] })).toBe(
      "Linked the Google Ads account Acme Search (123-456-7890)"
    );
    expect(say("sources.ads_accounts", { login: "g@example.com", added: [a, b], removed: [] })).toBe(
      "Linked 2 Google Ads accounts: Acme Search (123-456-7890) and 111-222-3333"
    );
    expect(say("sources.ads_accounts", { login: "g@example.com", added: [a], removed: [b] })).toBe(
      "Linked the Google Ads account Acme Search (123-456-7890); unlinked the Google Ads account 111-222-3333"
    );
    expect(say("sources.ads_accounts", { login: "g@example.com", added: [], removed: [b] })).toBe("Unlinked the Google Ads account 111-222-3333");
    expect(say("sources.ad_grants", { account: a, on: true })).toBe("Marked the Google Ads account Acme Search (123-456-7890) as a Google Ad Grants account");
    expect(say("sources.ad_grants", { account: b, on: false })).toBe("Unmarked the Google Ads account 111-222-3333 as a Google Ad Grants account");
  });

  it("covers Campaign Audit fixes", () => {
    const account = { id: "1234567890", name: "Acme Search" };
    expect(say("ads.audit_fixed", { account, setting: "Location option", to: "Presence", campaigns: ["A", "B"] })).toBe(
      'Changed the location option to "Presence" in 2 campaigns: A and B (the Google Ads account Acme Search (123-456-7890))'
    );
  });

  it("covers the Campaign Audit's tracking template", () => {
    expect(say("sources.audit_template", { from: null, to: "{lpurl}?a=1" })).toBe("Set the tracking template the Campaign Audit expects to {lpurl}?a=1");
    expect(say("sources.audit_template", { from: "{lpurl}?a=1", to: null })).toBe("Set the Campaign Audit back to the default tracking template");
  });

  it("covers key events and attribution", () => {
    expect(say("sources.key_event", { event: "sign_up" })).toBe("Marked sign_up as a key event in GA4");
    expect(say("sources.tracking_key", { replaced: true })).toBe("Replaced the attribution tracking key (the old snippet stopped sending)");
    expect(say("sources.tracking_key", { replaced: false })).toBe("Created the attribution tracking key");
    expect(say("sources.conversion_events", { from: [], to: ["sign_up", "demo"] })).toBe(
      "Set the extra attribution conversion events to sign_up and demo"
    );
    expect(say("sources.conversion_events", { from: ["demo"], to: [] })).toBe("Removed the extra attribution conversion events");
    expect(say("sources.bigquery_link", { property: "123" })).toBe("Linked the GA4 property 123 to BigQuery (daily export)");
  });
});

describe("Google Ads sentences", () => {
  it("pauses a term or a pattern", () => {
    expect(
      say("ads.paused", { source: "term", keyword: "free plumber", match: "exact", account: { id: "1", name: "A" }, campaigns: ["Search Brand"] })
    ).toBe('Paused the search term "free plumber" in Search Brand (exact match negative keyword)');
    expect(
      say("ads.paused", { source: "pattern", keyword: "free", match: "phrase", account: { id: "1", name: "A" }, campaigns: ["A", "B", "C", "D"] })
    ).toBe('Paused the pattern "free" in 4 campaigns: A, B, C and 1 more (phrase match negative keyword)');
  });

  it("undoes pauses, grouped by keyword", () => {
    expect(say("ads.undone", { undone: [{ keyword: "free", match: "phrase", campaign: "A" }] })).toBe('Undid the pause of "free" in A');
    expect(
      say("ads.undone", {
        undone: [
          { keyword: "free", match: "phrase", campaign: "A" },
          { keyword: "free", match: "phrase", campaign: "B" },
        ],
      })
    ).toBe('Undid the pause of "free" in 2 campaigns: A and B');
    expect(
      say("ads.undone", {
        undone: [
          { keyword: "free", match: "phrase", campaign: "A" },
          { keyword: "free", match: "phrase", campaign: "B" },
          { keyword: "jobs", match: "exact", campaign: "C" },
        ],
      })
    ).toBe('Undid 3 pauses: "free" in 2 campaigns and "jobs" in C');
  });
});

describe("other sentences", () => {
  it("covers clients and sharing", () => {
    expect(say("clients.created", {})).toBe("Added the client Acme Co");
    expect(say("clients.created", {}, null)).toBe("Added a client");
    expect(say("clients.locked", {})).toBe("Locked the dashboards, so only admins can change their layout");
    expect(say("clients.ads_images_on", {})).toBe("Let VizionIQ see the ad account images (Google Ads and Meta) when it picks images for campaign plans");
    expect(say("clients.ads_images_off", {})).toBe("Stopped VizionIQ seeing the ad account images (Google Ads and Meta) when it picks images for campaign plans");
    expect(say("sharing.portal_link_created", { protected: true })).toBe("Created a client portal link with a password");
    expect(say("sharing.portal_link_created", { protected: false })).toBe("Created a client portal link");
    expect(say("sharing.portal_link_revoked", { createdAt: "2026-12-03T10:00:00Z" })).toBe("Turned off a client portal link made Dec 3, 2026");
    expect(say("sharing.portal_link_revoked", { createdAt: "nope" })).toBe("Turned off a client portal link");
    expect(say("sharing.report_shown", { month: "2026-11" })).toBe("Showed the November 2026 report in the client portal");
    expect(say("sharing.report_hidden", { month: "2026-13" })).toBe("Stopped showing the a month's report in the client portal");
    expect(say("sharing.project_shared", { project: "Q4 launch", links: 1 })).toBe('Shared the Bulk Builder project "Q4 launch" (1 link)');
  });

  it("covers the bot filter", () => {
    expect(
      say("bots.rules_added", {
        count: 5,
        rules: [
          { dimension: "country", value: "China" },
          { dimension: "screenResolution", value: "800x600" },
          { dimension: "sourceMedium", value: "spam / referral" },
          { dimension: "browser", value: "HeadlessChrome" },
        ],
      })
    ).toBe("Added 5 rules to the bot filter: China (country), 800x600 (screen size), spam / referral (source / medium) and 2 more");
    expect(say("bots.rule_removed", { dimension: "city", value: "Ashburn" })).toBe("Removed the bot filter rule Ashburn (city)");
    expect(say("bots.filter_on", {})).toBe("Turned the bot filter on");
  });

  it("covers goals and summaries", () => {
    expect(
      say("reports.goals_saved", { month: "2026-12", goals: { leads: 120, sessions: 5000, adsSpend: 4000, adsCpl: 25.5 }, currency: "USD" })
    ).toBe("Set the monthly goals from December 2026: Leads 120, Sessions 5,000, Google Ads spend $4,000, Google Ads cost per lead $25.50");
    expect(say("reports.goals_saved", { month: "2026-12", goals: { leads: null, sessions: null, adsSpend: null, adsCpl: null }, currency: null })).toBe(
      "Cleared the monthly goals from December 2026"
    );
    expect(say("reports.summary_written", { month: "2026-11" })).toBe("Had VizionIQ write the November 2026 report summary");
    expect(say("reports.summary_edited", { month: "2026-11", first: true })).toBe("Wrote the November 2026 report summary");
    expect(say("reports.summary_edited", { month: "2026-11", first: false })).toBe("Edited the November 2026 report summary");
  });

  it("covers the brand voice and images", () => {
    expect(say("content.voice_saved", {})).toBe("Saved the brand voice for Content");
    expect(say("content.images_uploaded", { count: 2, names: ["a.png", "b.png"], channel: "linkedin" })).toBe(
      "Uploaded 2 images for LinkedIn to the Media Library: a.png and b.png"
    );
    expect(
      say("content.image_edited", {
        name: "hero.png",
        changes: {
          name: { from: "hero.png", to: "hero v2" },
          status: { from: "draft", to: "approved" },
          campaign: { from: "x", to: null },
        },
      })
    ).toBe('Edited the image "hero.png": renamed to "hero v2", status from Draft to Approved, campaign removed');
    expect(say("content.images_deleted", { count: 1, names: ["a.png"] })).toBe("Deleted 1 image from the Media Library: a.png");
  });
});

describe("campaign plan sentences", () => {
  it("names the plan, where it was copied from and its statuses", () => {
    expect(say("plans.created", { title: "Tax Free Week 2027", copiedFrom: null, datesMoved: false })).toBe('Created the campaign plan "Tax Free Week 2027"');
    expect(say("plans.created", { title: "Tax Free Week 2027", copiedFrom: "Tax Free Week 2026", datesMoved: true })).toBe(
      'Created the campaign plan "Tax Free Week 2027" from a copy of "Tax Free Week 2026", its dates moved a year later'
    );
    expect(say("plans.status", { title: "Holiday PMax", from: "draft", to: "with_client" })).toBe('Moved the campaign plan "Holiday PMax" from Draft to With client');
    expect(say("plans.status", { title: "Holiday PMax", from: "nope", to: "approved" })).toBe('Moved the campaign plan "Holiday PMax" to Approved');
    expect(say("plans.deleted", { title: "Old plan", status: "ended" })).toBe('Deleted the campaign plan "Old plan" (Ended)');
    const account = { id: "6232864939", name: "Vizionality" };
    expect(say("plans.ads_turned_on", { title: "Search Q1", account, campaigns: ["Dashboard_US"] })).toMatch(/^Turned on .*Dashboard_US.* in .*Vizionality.* from the campaign plan "Search Q1"$/);
    expect(say("plans.ads_paused", { title: "Search Q1", account, campaigns: ["A", "B"] })).toMatch(/^Paused .*A.*B.* in .*Vizionality.* from the campaign plan "Search Q1"$/);
    expect(say("plans.deleted", {})).toBe("Deleted a campaign plan");
  });

  it("says when Claude drafted or imported a plan", () => {
    expect(say("plans.created", { title: "Spring 2027", copiedFrom: null, datesMoved: false, source: "claude", example: "Tax Free Week 2026" })).toBe(
      'Had VizionIQ draft the campaign plan "Spring 2027" in the format of "Tax Free Week 2026"'
    );
    expect(say("plans.created", { title: "Spring 2027", copiedFrom: null, datesMoved: false, source: "claude", example: null })).toBe(
      'Had VizionIQ draft the campaign plan "Spring 2027"'
    );
    expect(say("plans.created", { title: "Playsets", copiedFrom: null, datesMoved: false, source: "import", file: "Playsets.docx" })).toBe(
      'Imported the campaign plan "Playsets" from "Playsets.docx" with VizionIQ'
    );
    expect(say("plans.created", { title: "Playsets", copiedFrom: null, datesMoved: false, source: "import", file: null })).toBe(
      'Imported the campaign plan "Playsets" with VizionIQ'
    );
    expect(say("content.facts_saved", {})).toBe("Saved the facts about the business that VizionIQ may use");
  });

  it("says what went to the client and what they answered", () => {
    expect(say("plans.sent", { title: "Spring 2027", version: 2, final: false })).toBe('Sent version 2 of the campaign plan "Spring 2027" to the client for review');
    expect(say("plans.sent", { title: "Spring 2027", version: 3, final: true })).toBe(
      'Sent version 3 of the campaign plan "Spring 2027" to the client as the final version'
    );
    expect(say("plans.client_decision", { title: "Spring 2027", version: 2, decision: "approved", name: "Jane" })).toBe(
      'Approved version 2 of the campaign plan "Spring 2027"'
    );
    expect(say("plans.client_decision", { title: "Spring 2027", version: 2, decision: "changes_requested", name: "Jane" })).toBe(
      'Asked for changes to version 2 of the campaign plan "Spring 2027"'
    );
    expect(say("plans.review_link", { title: "Spring 2027", change: "created" })).toBe('Made a review link for the campaign plan "Spring 2027"');
    expect(say("plans.review_link", { title: "Spring 2027", change: "revoked" })).toBe('Turned off the review link of the campaign plan "Spring 2027"');
    expect(say("plans.review_link", { title: "Spring 2027", change: "password_set" })).toBe('Set a password on the review link of the campaign plan "Spring 2027"');
  });

  it("says what happened to a launch step", () => {
    const step = (change: string) => say("plans.launch_step", { title: "Spring 2027", step: "Turn on Garage_Search", change });
    expect(step("done")).toBe('Marked "Turn on Garage_Search" done in the campaign plan "Spring 2027"');
    expect(step("undone")).toBe('Marked "Turn on Garage_Search" not done in the campaign plan "Spring 2027"');
    expect(step("note")).toBe('Changed the note on "Turn on Garage_Search" in the campaign plan "Spring 2027"');
    expect(step("added")).toBe('Added the launch step "Turn on Garage_Search" to the campaign plan "Spring 2027"');
    expect(step("edited")).toBe('Changed the launch step "Turn on Garage_Search" in the campaign plan "Spring 2027"');
    expect(step("removed")).toBe('Removed the launch step "Turn on Garage_Search" from the campaign plan "Spring 2027"');
    expect(say("plans.launch_step", { change: "nope" })).toBe("Changed a launch step in a campaign plan");
  });

  it("says which comment the team deleted from a plan's review", () => {
    expect(say("plans.comment_deleted", { title: "Spring 2027", author: "Jo", by: "client", reply: false, replies: 2 })).toBe(
      'Deleted a comment by "Jo" (client) and its 2 replies on the campaign plan "Spring 2027"'
    );
    expect(say("plans.comment_deleted", { title: "Spring 2027", author: "Jo", by: "client", reply: false, replies: 1 })).toBe(
      'Deleted a comment by "Jo" (client) and its reply on the campaign plan "Spring 2027"'
    );
    expect(say("plans.comment_deleted", { title: "Spring 2027", author: "Sam Lee", by: "team", reply: true, replies: 0 })).toBe(
      'Deleted a reply by "Sam Lee" on the campaign plan "Spring 2027"'
    );
    expect(say("plans.comment_deleted", {})).toBe("Deleted a comment on a campaign plan");
  });
});

describe("sameClients", () => {
  it("compares client lists as sets, with null for every client", () => {
    expect(sameClients(null, null)).toBe(true);
    expect(sameClients(null, [])).toBe(false);
    expect(sameClients(["a"], null)).toBe(false);
    expect(sameClients(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameClients(["a", "b"], ["a"])).toBe(false);
    expect(sameClients(["a", "a"], ["a"])).toBe(true);
    expect(sameClients(["a"], ["b"])).toBe(false);
  });
});

describe("listOf", () => {
  it("joins with commas and and", () => {
    expect(listOf([])).toBe("");
    expect(listOf(["a"])).toBe("a");
    expect(listOf(["a", "b"])).toBe("a and b");
    expect(listOf(["a", "b", "c"])).toBe("a, b and c");
    expect(listOf(["a", "b", "c", "d"])).toBe("a, b, c and 1 more");
    expect(listOf(["a"], 3, 1200)).toBe("a and 1,199 more");
  });
});

describe("cleanDetails", () => {
  it("keeps JSON values and drops secret keys at any depth", () => {
    expect(
      cleanDetails({
        member: "jo@example.com",
        token: "abc",
        nested: { refresh_token: "x", password: "y", keep: 1, list: [{ key: "z", ok: true }] },
        bad: Number.NaN,
        fn: () => 1,
        when: undefined,
      })
    ).toEqual({ member: "jo@example.com", nested: { keep: 1, list: [{ ok: true }] }, bad: null });
  });

  it("caps text, lists and depth", () => {
    const out = cleanDetails({ text: "x".repeat(1000), list: Array.from({ length: 80 }, (_, i) => i), deep: { a: { b: { c: { d: 1 } } } } });
    expect((out.text as string).length).toBe(300);
    expect((out.list as number[]).length).toBe(50);
    expect(out.deep).toEqual({ a: { b: { c: {} } } });
  });

  it("replaces details that are still too large", () => {
    const big = { names: Array.from({ length: 50 }, () => "y".repeat(300)) };
    expect(cleanDetails(big)).toEqual({ truncated: true });
    expect(cleanDetails(null)).toEqual({});
    expect(cleanDetails(["a"])).toEqual({});
  });
});

describe("entries", () => {
  const row: ActivityRow = {
    id: 42,
    created_at: "2026-12-13T16:00:00Z",
    actor_id: "11111111-2222-3333-4444-555555555555",
    actor_email: "jo@example.com",
    client_slug: "acme",
    client_name: "Acme (old name)",
    action: "bots.filter_off",
    details: {},
  };

  it("shows the client by its name now, else as it was", () => {
    expect(toActivityEntry(row, names)).toEqual({
      id: 42,
      at: "2026-12-13T16:00:00Z",
      actor: "jo@example.com",
      actorId: row.actor_id,
      group: "bots",
      client: { slug: "acme", name: "Acme Co" },
      text: "Turned the bot filter off, so reports include the traffic its rules leave out",
    });
    expect(toActivityEntry({ ...row, client_slug: "gone", client_name: "Gone Ltd" }, names).client).toEqual({ slug: "gone", name: "Gone Ltd" });
    expect(toActivityEntry({ ...row, action: "clients.created" }, names).text).toBe("Added the client Acme Co");
  });

  it("handles account entries and missing emails", () => {
    const e = toActivityEntry({ ...row, client_slug: null, client_name: null, actor_email: null, action: "team.joined", details: { role: "viewer" } }, names);
    expect(e.client).toBeNull();
    expect(e.actor).toBe("Someone");
    // A client's answer on a review link: the name they typed.
    const answer = { ...row, actor_id: null, actor_email: null, action: "plans.client_decision", details: { title: "Spring", version: 1, decision: "approved", name: "Jane" } };
    expect(toActivityEntry(answer, names).actor).toBe("Jane (client)");
    expect(toActivityEntry({ ...answer, details: {} }, names).actor).toBe("The client");
    expect(e.text).toBe("Joined the team as Viewer");
  });

  it("groups runs of the same day", () => {
    const list = [{ at: "2026-12-13T10:00:00Z" }, { at: "2026-12-13T01:00:00Z" }, { at: "2026-12-12T23:00:00Z" }];
    expect(groupByDay(list, (iso) => iso.slice(0, 10))).toEqual([
      { day: "2026-12-13", entries: [list[0], list[1]] },
      { day: "2026-12-12", entries: [list[2]] },
    ]);
    expect(groupByDay([], (iso) => iso)).toEqual([]);
  });

  it("writes the export rows", () => {
    const e = toActivityEntry(row, names);
    expect(activityCsvRows([e, { ...e, client: null, group: null }], (iso) => iso.slice(0, 10))).toEqual([
      { When: "2026-12-13", Who: "jo@example.com", Client: "Acme Co", Type: "Bot filter", What: e.text },
      { When: "2026-12-13", Who: "jo@example.com", Client: "Account", Type: "Other", What: e.text },
    ]);
  });
});

describe("the page's query", () => {
  it("reads valid filters and drops the rest", () => {
    const q = parseActivityQuery(
      new URLSearchParams("client=acme&group=bots&person=11111111-2222-3333-4444-55555555555A&q=%20Free%20&before=120&limit=500")
    );
    expect(q).toEqual({
      client: "acme",
      account: false,
      group: "bots",
      person: "11111111-2222-3333-4444-55555555555a",
      q: "free",
      before: 120,
      limit: 200,
    });
    expect(parseActivityQuery(new URLSearchParams("client=Bad%20Slug&group=nope&person=x&before=-1&limit=0&account=1"))).toEqual({
      client: null,
      account: true,
      group: null,
      person: null,
      q: "",
      before: null,
      limit: 50,
    });
  });

  it("escapes LIKE wildcards", () => {
    expect(containsPattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
    expect(containsPattern("free")).toBe("%free%");
  });

  it("keeps 2 years", () => {
    expect(activityCutoff(Date.parse("2026-12-13T00:00:00Z"))).toBe("2024-12-13T00:00:00.000Z");
  });
});
