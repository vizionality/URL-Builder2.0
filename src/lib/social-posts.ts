// The Bulk Builder's Social posts project. Every client has one, beside the
// other projects and outside their MAX_PROJECTS limit, and it can't be renamed
// or deleted. It shows the posts marked as posted in Content with the tagged
// links that went out (read from Content each time, never copied into the
// project), then rows the team adds for posts made elsewhere, saved with the
// client's Bulk data like any row, with an optional Posted date and live post
// link. Pure helpers, unit-tested.
import { PLATFORMS, UTM_MEDIUM, type ContentPost, type TakenContent } from "@/lib/content";
import { rowContent, rowLink } from "@/lib/bulk-rows";
import { localToday } from "@/lib/dates";
import type { BulkProject, BulkProjectsState, BulkRow } from "@/lib/types";

export const SOCIAL_PROJECT_ID = "social-posts";
export const SOCIAL_PROJECT_NAME = "Social posts";

export const isSocialProject = (p: { id: string }): boolean => p.id === SOCIAL_PROJECT_ID;

const emptySocialProject = (): BulkProject => ({ id: SOCIAL_PROJECT_ID, name: SOCIAL_PROJECT_NAME, rows: [] });

// ---------------------------------------------------------------------------
// The project beside the others

// The projects that count toward MAX_PROJECTS, in their saved order.
export function regularProjects(state: BulkProjectsState): BulkProject[] {
  return state.projects.filter((p) => !isSocialProject(p));
}

// The Social posts project as saved, or an empty one until it's first used.
export function socialProject(state: BulkProjectsState): BulkProject {
  return state.projects.find(isSocialProject) ?? emptySocialProject();
}

// The state with the Social posts project saved (after the others).
export function withSocialProject(state: BulkProjectsState): BulkProjectsState {
  return state.projects.some(isSocialProject) ? state : { ...state, projects: [...state.projects, emptySocialProject()] };
}

// The project on screen: the open one, else the first of the others, else
// Social posts.
export function openProject(state: BulkProjectsState): BulkProject {
  if (state.activeProjectId === SOCIAL_PROJECT_ID) return socialProject(state);
  const regular = regularProjects(state);
  return regular.find((p) => p.id === state.activeProjectId) ?? regular[0] ?? socialProject(state);
}

// Opens a project. Opening Social posts saves it, so the open project is
// always a saved one (lib/storage-merge.ts keeps it open across syncs).
export function withOpenProject(state: BulkProjectsState, projectId: string): BulkProjectsState {
  const base = projectId === SOCIAL_PROJECT_ID ? withSocialProject(state) : state;
  return { ...base, activeProjectId: projectId };
}

// Applies `update` to one project's rows (Social posts is saved first if it
// isn't yet). A project someone deleted since is left alone.
export function withProjectRows(state: BulkProjectsState, projectId: string, update: (rows: BulkRow[]) => BulkRow[]): BulkProjectsState {
  const base = projectId === SOCIAL_PROJECT_ID ? withSocialProject(state) : state;
  return { ...base, projects: base.projects.map((p) => (p.id === projectId ? { ...p, rows: update(p.rows) } : p)) };
}

// Adds a project and opens it, unless the others already reach `max`. Once it's
// there (the change applied again), it only opens it.
export function withNewProject(state: BulkProjectsState, project: BulkProject, max: number): BulkProjectsState {
  if (state.projects.some((p) => p.id === project.id)) return { ...state, activeProjectId: project.id };
  if (regularProjects(state).length >= max) return state;
  return { projects: [...state.projects, project], activeProjectId: project.id };
}

// Deletes one of the other projects, keeping at least one of them; when the
// open one goes, the one before it opens. Social posts stays.
export function withoutProject(state: BulkProjectsState, projectId: string): BulkProjectsState {
  const regular = regularProjects(state);
  const idx = regular.findIndex((p) => p.id === projectId);
  if (idx < 0 || regular.length <= 1) return state;
  const remaining = regular.filter((p) => p.id !== projectId);
  const activeProjectId = state.activeProjectId === projectId ? remaining[Math.max(idx - 1, 0)].id : state.activeProjectId;
  return { projects: state.projects.filter((p) => p.id !== projectId), activeProjectId };
}

// ---------------------------------------------------------------------------
// Content's posts

// A Content post as a Bulk Builder row (Share, Copy to project): its link as
// it went out, built when it went live.
export function postRow(post: ContentPost, id: string): BulkRow {
  return {
    id,
    baseUrl: post.linkUrl,
    source: PLATFORMS[post.platform].utmSource,
    medium: UTM_MEDIUM,
    campaign: post.campaign,
    content: post.utmContent,
    generatedUrl: post.link,
    builtAt: new Date(post.postedAt).toISOString(),
  };
}

// Every Content draft's utm_content, lowercase (GA4's results match it
// ignoring case), with the tagged links it makes.
export type TakenContents = Map<string, Set<string>>;

export function takenContents(contents: TakenContent[]): TakenContents {
  const out: TakenContents = new Map();
  for (const c of contents) {
    const key = c.utmContent.trim().toLowerCase();
    if (!key) continue;
    const links = out.get(key) ?? new Set<string>();
    if (c.link) links.add(c.link);
    out.set(key, links);
  }
  return out;
}

// Whether a row's UTM Content is one a Content draft uses, in a link other
// than that draft's own: the draft's results would count this link's visits
// too. A copy of a post's own link is the same link, so it isn't flagged.
export function reusesPostContent(row: BulkRow, taken: TakenContents): boolean {
  const key = rowContent(row).trim().toLowerCase();
  const links = key ? taken.get(key) : undefined;
  if (!links) return false;
  const link = rowLink(row);
  return !link || !links.has(link);
}

// The day a post went live on this device's calendar.
export function postDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : localToday(d);
}

// Social posts as Export writes them: Content's posts first, then the rows
// added here.
export function socialCsv(posts: ContentPost[], rows: BulkRow[], dayOf: (iso: string) => string = postDay): Record<string, string>[] {
  return [
    ...posts.map((p) => {
      const r = postRow(p, p.id);
      return {
        from: "Content",
        posted: dayOf(p.postedAt),
        baseUrl: r.baseUrl,
        source: r.source,
        medium: r.medium,
        campaign: r.campaign,
        content: p.utmContent,
        generatedUrl: p.link,
        postUrl: p.postUrl ?? "",
      };
    }),
    ...rows.map((r) => ({
      from: "Added here",
      posted: r.postedAt ?? "",
      baseUrl: r.baseUrl,
      source: r.source,
      medium: r.medium,
      campaign: r.campaign,
      content: rowContent(r),
      generatedUrl: r.generatedUrl,
      postUrl: r.postUrl ?? "",
    })),
  ];
}
