import { describe, expect, it } from "vitest";
import {
  SOCIAL_PROJECT_ID,
  SOCIAL_PROJECT_NAME,
  openProject,
  postRow,
  regularProjects,
  reusesPostContent,
  socialCsv,
  socialProject,
  takenContents,
  withNewProject,
  withOpenProject,
  withProjectRows,
  withSocialProject,
  withoutProject,
} from "@/lib/social-posts";
import { rowLink, withOptionValues } from "@/lib/bulk-rows";
import type { ContentPost } from "@/lib/content";
import type { BulkProjectsState, BulkRow } from "@/lib/types";

const row = (over: Partial<BulkRow> = {}): BulkRow => ({
  id: "r1",
  baseUrl: "https://example.com/",
  source: "instagram",
  medium: "social",
  campaign: "2026_q4_sale",
  content: "",
  generatedUrl: "",
  ...over,
});

const project = (id: string, rows: BulkRow[] = []) => ({ id, name: id, rows });

const state = (ids: string[], activeProjectId = ids[0]): BulkProjectsState => ({
  projects: ids.map((id) => project(id)),
  activeProjectId,
});

const post: ContentPost = {
  id: "11111111-2222-3333-4444-555555555555",
  platform: "linkedin",
  topic: "Fall sale",
  linkUrl: "https://example.com/fall",
  campaign: "2026_q4_fall_sale",
  utmContent: "li_fall_sale_abcde",
  link: "https://example.com/fall?utm_source=linkedin&utm_medium=social&utm_campaign=2026_q4_fall_sale&utm_content=li_fall_sale_abcde",
  postedAt: "2026-12-01T15:00:00+00:00",
  postUrl: "https://www.linkedin.com/feed/update/1",
};

describe("the Social posts project beside the others", () => {
  it("is there for every client, empty until it's used, and doesn't count toward the limit", () => {
    const s = state(["p1", "p2"]);
    expect(regularProjects(s).map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(socialProject(s)).toEqual({ id: SOCIAL_PROJECT_ID, name: SOCIAL_PROJECT_NAME, rows: [] });
    const saved = withSocialProject(s);
    expect(saved.projects.map((p) => p.id)).toEqual(["p1", "p2", SOCIAL_PROJECT_ID]);
    expect(withSocialProject(saved)).toBe(saved);
    expect(regularProjects(saved).map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("opens Social posts by saving it, and shows the first other project when the open one is gone", () => {
    const opened = withOpenProject(state(["p1"]), SOCIAL_PROJECT_ID);
    expect(opened.activeProjectId).toBe(SOCIAL_PROJECT_ID);
    expect(opened.projects.map((p) => p.id)).toEqual(["p1", SOCIAL_PROJECT_ID]);
    expect(openProject(opened).id).toBe(SOCIAL_PROJECT_ID);
    // Open but not saved (an older copy): still shown, empty.
    expect(openProject(state(["p1"], SOCIAL_PROJECT_ID)).id).toBe(SOCIAL_PROJECT_ID);
    expect(openProject(state(["p1", "p2"], "gone")).id).toBe("p1");
    expect(withOpenProject(state(["p1", "p2"]), "p2")).toEqual({ ...state(["p1", "p2"]), activeProjectId: "p2" });
  });

  it("adds rows to Social posts, saving it first when it isn't yet", () => {
    const next = withProjectRows(state(["p1"]), SOCIAL_PROJECT_ID, (rows) => [...rows, row()]);
    expect(socialProject(next).rows).toHaveLength(1);
    expect(next.projects[0].rows).toEqual([]);
    // A project deleted meanwhile is left alone.
    const s = state(["p1"]);
    expect(withProjectRows(s, "gone", (rows) => [...rows, row()]).projects).toEqual(s.projects);
  });

  it("counts only the other projects toward the limit", () => {
    const full = withSocialProject(state(["p1", "p2"]));
    expect(withNewProject(full, project("p3"), 3).projects.map((p) => p.id)).toEqual(["p1", "p2", SOCIAL_PROJECT_ID, "p3"]);
    expect(withNewProject(full, project("p3"), 3).activeProjectId).toBe("p3");
    expect(withNewProject(full, project("p3"), 2)).toBe(full);
  });

  it("adds a project once when the change is applied again", () => {
    const once = withNewProject(withSocialProject(state(["p1"])), project("p2"), 5);
    const twice = withNewProject({ ...once, activeProjectId: "p1" }, project("p2"), 5);
    expect(twice.projects.map((p) => p.id)).toEqual(once.projects.map((p) => p.id));
    expect(twice.activeProjectId).toBe("p2");
    // At the limit, the project already there still opens.
    expect(withNewProject({ ...once, activeProjectId: "p1" }, project("p2"), 2).activeProjectId).toBe("p2");
  });

  it("never deletes Social posts or the last other project, and opens the one before when the open one goes", () => {
    const s = withSocialProject(state(["p1", "p2", "p3"], "p2"));
    expect(withoutProject(s, SOCIAL_PROJECT_ID)).toBe(s);
    const after = withoutProject(s, "p2");
    expect(after.projects.map((p) => p.id)).toEqual(["p1", "p3", SOCIAL_PROJECT_ID]);
    expect(after.activeProjectId).toBe("p1");
    expect(withoutProject({ ...s, activeProjectId: "p1" }, "p1").activeProjectId).toBe("p2");
    expect(withoutProject(s, "p3").activeProjectId).toBe("p2");
    const one = withSocialProject(state(["p1"]));
    expect(withoutProject(one, "p1")).toBe(one);
    expect(withoutProject(s, "gone")).toBe(s);
  });
});

describe("Content's posts", () => {
  it("become rows with the link that went out, built when it went live", () => {
    const r = postRow(post, "copy-1");
    expect(r).toEqual({
      id: "copy-1",
      baseUrl: "https://example.com/fall",
      source: "linkedin",
      medium: "social",
      campaign: "2026_q4_fall_sale",
      content: "li_fall_sale_abcde",
      generatedUrl: post.link,
      builtAt: "2026-12-01T15:00:00.000Z",
    });
    // The row makes the same link again.
    expect(rowLink(r)).toBe(post.link);
  });

  it("flag a row that reuses a draft's utm_content in another link, ignoring case", () => {
    const taken = takenContents([
      { utmContent: post.utmContent, link: post.link },
      { utmContent: "fb_no_link_zzzzz", link: null },
    ]);
    expect(reusesPostContent(row({ content: "LI_Fall_Sale_ABCDE" }), taken)).toBe(true);
    expect(reusesPostContent(row({ content: "fb_no_link_zzzzz" }), taken)).toBe(true);
    // Not a link yet: still flagged while typing.
    expect(reusesPostContent(row({ baseUrl: "", content: post.utmContent }), taken)).toBe(true);
    // A copy of the post's own link is the same link.
    expect(reusesPostContent(postRow(post, "copy"), taken)).toBe(false);
    expect(reusesPostContent(row({ content: "story" }), taken)).toBe(false);
    expect(reusesPostContent(row({ content: "" }), taken)).toBe(false);
    // Rows from before UTM Content read it from their link.
    const legacy = { ...row({ generatedUrl: `https://example.com/?utm_source=instagram&utm_medium=social&utm_campaign=2026_q4_sale&utm_content=${post.utmContent}` }) };
    delete legacy.content;
    expect(reusesPostContent(legacy, taken)).toBe(true);
  });

  it("export with the rows added here, each saying where it came from", () => {
    const added = row({ id: "a", content: "reel", generatedUrl: "https://example.com/?x=1", postedAt: "2026-12-02", postUrl: "https://instagram.com/p/1" });
    const csv = socialCsv([post], [added, row({ id: "b" })], (iso) => iso.slice(0, 10));
    expect(csv).toEqual([
      {
        from: "Content",
        posted: "2026-12-01",
        baseUrl: "https://example.com/fall",
        source: "linkedin",
        medium: "social",
        campaign: "2026_q4_fall_sale",
        content: "li_fall_sale_abcde",
        generatedUrl: post.link,
        postUrl: "https://www.linkedin.com/feed/update/1",
      },
      {
        from: "Added here",
        posted: "2026-12-02",
        baseUrl: "https://example.com/",
        source: "instagram",
        medium: "social",
        campaign: "2026_q4_sale",
        content: "reel",
        generatedUrl: "https://example.com/?x=1",
        postUrl: "https://instagram.com/p/1",
      },
      {
        from: "Added here",
        posted: "",
        baseUrl: "https://example.com/",
        source: "instagram",
        medium: "social",
        campaign: "2026_q4_sale",
        content: "",
        generatedUrl: "",
        postUrl: "",
      },
    ]);
  });
});

describe("withOptionValues", () => {
  const options = { sources: ["google"], mediums: ["cpc"], campaigns: ["spring_sale"] };

  it("adds the values that are missing, trimmed", () => {
    expect(withOptionValues(options, { source: " linkedin ", medium: "social", campaign: "spring_sale" })).toEqual({
      sources: ["google", "linkedin"],
      mediums: ["cpc", "social"],
      campaigns: ["spring_sale"],
    });
  });

  it("returns the same options when nothing is new", () => {
    expect(withOptionValues(options, { source: "google", medium: "", campaign: undefined })).toBe(options);
  });
});
