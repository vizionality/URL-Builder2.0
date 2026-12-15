"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Trash2,
  Plus,
  Copy,
  Check,
  ChevronDown,
  Pencil,
  X,
  Share2,
  Link as LinkIcon,
  Megaphone,
  Import,
  SquarePen,
} from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { StatCard } from "@/components/StatCard";
import { ViewerNotice } from "@/components/ViewerNotice";
import { ImportPanel } from "@/components/bulk/ImportPanel";
import { LinkCell, RowInputCells } from "@/components/bulk/RowCells";
import { SaveStatusLine } from "@/components/bulk/SaveStatusLine";
import { SocialPostsTable } from "@/components/bulk/SocialPostsTable";
import { UtmTabs } from "@/components/UtmTabs";
import {
  BULK_FULL,
  importedRow,
  isBlankRow,
  optionsAfterImport,
  saveRoom,
  withImportedRows,
  type ImportRow,
} from "@/lib/bulk-import";
import { editRow, rowContent, rowLink, withOptionValues, withRowsAdded } from "@/lib/bulk-rows";
import { api, useClientPath } from "@/lib/client-scope";
import { draftPostQuery } from "@/lib/content-bulk";
import { downloadCsv } from "@/lib/csv";
import { localToday } from "@/lib/dates";
import { MAX_PROJECTS, STORAGE_KEYS, useBulkProjects, useSaveStatus, useUtmOptions } from "@/lib/storage";
import { waitingHere } from "@/lib/storage-merge";
import {
  SOCIAL_PROJECT_ID,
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
  withoutProject,
} from "@/lib/social-posts";
import { useContentLinks } from "@/lib/use-content-links";
import { hasRole, useMe } from "@/lib/use-me";
import type { ContentPost } from "@/lib/content";
import type { BulkProject, BulkProjectsState, BulkRow } from "@/lib/types";
import { copyText } from "@/lib/clipboard";

const MAX_PROJECT_NAME_LENGTH = 30;

function emptyRow(): BulkRow {
  return {
    id: crypto.randomUUID(),
    baseUrl: "",
    source: "",
    medium: "",
    campaign: "",
    content: "",
    generatedUrl: "",
  };
}

// What the page saves: the projects, and UTM Options (rows add their values).
const SAVED_KEYS = [STORAGE_KEYS.bulkProjects, STORAGE_KEYS.utmOptions];

export default function BulkBuilderPage() {
  const [projectsState, setProjectsState] = useBulkProjects();
  const [options, setOptions] = useUtmOptions();
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Whether the changes reached the account (lib/storage.ts).
  const save = useSaveStatus(SAVED_KEYS);
  // An add refused because the client's data would be too large to save.
  const [full, setFull] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  const [sharing, setSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  // The last import, for Undo: the rows it added to which project.
  const [lastImport, setLastImport] = useState<{
    projectId: string;
    projectName: string;
    ids: string[];
  } | null>(null);

  // Social posts sits beside the other projects, outside their limit, with the
  // posts marked as posted in Content (lib/social-posts.ts).
  const regular = regularProjects(projectsState);
  const activeProject = openProject(projectsState);
  const isSocial = activeProject.id === SOCIAL_PROJECT_ID;
  const rows = activeProject.rows;
  const content = useContentLinks();
  const posts = useMemo(() => content.links?.posts ?? [], [content.links]);
  const taken = useMemo(() => takenContents(content.links?.contents ?? []), [content.links]);
  // Links an import into Social posts skips: they're there from Content.
  const contentLinks = useMemo(
    () => (isSocial ? posts.map((p) => p.link) : []),
    [isSocial, posts]
  );
  // Draft a post opens Content with a row's link and campaign, for those who
  // write there (analysts and admins).
  const to = useClientPath();
  const canDraft = hasRole(useMe(), "analyst");

  // A row counts as a UTM once it produces a valid generated URL.
  const countUtms = (projectRows: BulkRow[]) =>
    projectRows.filter((row) => rowLink(row) !== "").length;
  const projectCount = regular.length;
  const socialCount = countUtms(socialProject(projectsState).rows) + posts.length;
  const utmsInProject = isSocial ? socialCount : countUtms(rows);
  const totalUtms =
    regular.reduce((sum, project) => sum + countUtms(project.rows), 0) +
    socialCount;

  // A link here can open a project (/bulk?project=social-posts, from Content).
  useEffect(() => {
    const url = new URL(window.location.href);
    const wanted = url.searchParams.get("project");
    if (!wanted) return;
    url.searchParams.delete("project");
    window.history.replaceState(window.history.state, "", url);
    setProjectsState((prev) =>
      wanted === SOCIAL_PROJECT_ID || regularProjects(prev).some((p) => p.id === wanted)
        ? withOpenProject(prev, wanted)
        : prev
    );
  }, [setProjectsState]);

  useEffect(() => {
    if (!menuOpen) return;
    function handlePointerDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setRenamingId(null);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMenuOpen(false);
        setRenamingId(null);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  // Whether the client's data still saves to the account with an add (says
  // so when it doesn't).
  function hasRoom(after: BulkProjectsState): boolean {
    const fits = saveRoom(projectsState, after, 1) === null;
    setFull(!fits);
    return fits;
  }

  // The header's Save: tries again what didn't save, else confirms (not while
  // a save is under way or was refused).
  function confirmSave(): boolean {
    if (waitingHere(save.status)) {
      save.retry();
      return false;
    }
    return save.status?.state !== "saving" && save.status?.state !== "refused";
  }

  async function shareProject() {
    setSharing(true);
    setShareError(null);
    setShareUrl(null);
    try {
      const res = await fetch(api("/api/projects/share"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: activeProject.name,
          rows: [
            ...(isSocial ? posts.map((p) => postRow(p, `content-${p.id}`)) : []),
            ...activeProject.rows,
          ].map((row) => ({ ...row, content: rowContent(row) })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create share link.");
      setShareUrl(`${window.location.origin}/shared/${data.id}`);
    } catch (err) {
      setShareError(
        err instanceof Error ? err.message : "Failed to create share link."
      );
    } finally {
      setSharing(false);
    }
  }

  async function copyShareUrl() {
    if (!shareUrl) return;
    if (await copyText(shareUrl, "Copy this share link:")) {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 1500);
    }
  }

  // Changes are applied again to the team's latest copy when they're saved
  // (lib/storage.ts), so they name the project shown here and make new ids
  // outside the updater.
  function updateActiveProjectRows(
    updater: (rows: BulkRow[]) => BulkRow[]
  ) {
    const projectId = activeProject.id;
    setProjectsState((prev) => withProjectRows(prev, projectId, updater));
  }

  function updateRow(id: string, patch: Partial<BulkRow>) {
    // Made outside the change, so applying it again after a conflict gives the
    // same result.
    const now = new Date().toISOString();
    updateActiveProjectRows((prevRows) =>
      prevRows.map((row) => (row.id === id ? editRow(row, patch, now) : row))
    );
  }

  function addRow() {
    // Rows added to Social posts went live today unless changed.
    const row = isSocial ? { ...emptyRow(), postedAt: localToday() } : emptyRow();
    const add = (prevRows: BulkRow[]) => withRowsAdded(prevRows, [row]);
    if (!hasRoom(withProjectRows(projectsState, activeProject.id, add))) return;
    updateActiveProjectRows(add);
  }

  function deleteRow(id: string) {
    setFull(false);
    updateActiveProjectRows((prevRows) =>
      prevRows.filter((row) => row.id !== id)
    );
  }

  function clearAll() {
    if (rows.length === 0) return;
    if (
      !window.confirm(
        isSocial
          ? "Delete the rows you added to Social posts? Posts from Content stay."
          : "Delete all rows from this project?"
      )
    ) {
      return;
    }
    setFull(false);
    updateActiveProjectRows(() => []);
  }

  // Every link in the project: Social posts' posts from Content first.
  const projectUrls = [
    ...(isSocial ? posts.map((p) => p.link) : []),
    ...rows.map((row) => row.generatedUrl).filter(Boolean),
  ];

  async function copyAll() {
    if (projectUrls.length === 0) return;
    if (await copyText(projectUrls.join("\n"), "Copy these URLs:")) {
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1500);
    }
  }

  async function copyUrl(id: string, url: string) {
    if (!url) return;
    if (await copyText(url, "Copy this URL:")) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1500);
    }
  }

  // A post's link as an editable row in another project, its values added to
  // UTM Options so the row's dropdowns show them.
  function copyPostTo(post: ContentPost, project: BulkProject) {
    const row = postRow(post, crypto.randomUUID());
    const add = (prevRows: BulkRow[]) => withRowsAdded(prevRows, [row]);
    if (!hasRoom(withProjectRows(projectsState, project.id, add))) return;
    setOptions((prev) => withOptionValues(prev, row));
    setProjectsState((prev) => withProjectRows(prev, project.id, add));
  }

  // Adds the rows an import found to the open project, with their values in
  // UTM Options; the empty rows on screen give way. Refused when the client's
  // data would be too large to save to the account.
  function importRows(found: ImportRow[]): string | null {
    const projectId = activeProject.id;
    const added = found.map((r) => importedRow(r, crypto.randomUUID(), isSocial));
    const blankIds = rows.filter(isBlankRow).map((r) => r.id);
    const update = (prevRows: BulkRow[]) =>
      withImportedRows(prevRows, added, blankIds);
    const room = saveRoom(
      projectsState,
      withProjectRows(projectsState, projectId, update),
      added.length
    );
    if (room !== null) {
      return room > 0
        ? `That's more than this client's Bulk Builder can save. About ${room} of these rows fit: import fewer, or delete rows you no longer need first.`
        : "This client's Bulk Builder is full. Delete rows you no longer need, then import.";
    }
    setOptions((prev) => optionsAfterImport(prev, added));
    setProjectsState((prev) => withProjectRows(prev, projectId, update));
    setFull(false);
    setImportOpen(false);
    setLastImport({
      projectId,
      projectName: activeProject.name,
      ids: added.map((r) => r.id),
    });
    return null;
  }

  // Takes the last import's rows out again (values it added to UTM Options
  // stay).
  function undoImport() {
    if (!lastImport) return;
    const ids = new Set(lastImport.ids);
    setProjectsState((prev) =>
      withProjectRows(prev, lastImport.projectId, (prevRows) =>
        prevRows.filter((row) => !ids.has(row.id))
      )
    );
    setLastImport(null);
  }

  function handleExport() {
    if (isSocial) {
      downloadCsv("social-posts.csv", socialCsv(posts, rows));
      return;
    }
    downloadCsv(
      "bulk-utm-urls.csv",
      rows.map((row) => ({
        baseUrl: row.baseUrl,
        source: row.source,
        medium: row.medium,
        campaign: row.campaign,
        content: rowContent(row),
        generatedUrl: row.generatedUrl,
      }))
    );
  }

  function switchProject(id: string) {
    setProjectsState((prev) => withOpenProject(prev, id));
    setMenuOpen(false);
  }

  function createProject() {
    const id = crypto.randomUUID();
    const firstRow = emptyRow();
    const create = (prev: BulkProjectsState) =>
      withNewProject(
        prev,
        { id, name: `Project ${regularProjects(prev).length + 1}`, rows: [firstRow] },
        MAX_PROJECTS
      );
    setMenuOpen(false);
    if (!hasRoom(create(projectsState))) return;
    setProjectsState(create);
  }

  function startRename(project: BulkProject) {
    setRenamingId(project.id);
    setRenameDraft(project.name);
  }

  function commitRename(id: string) {
    const trimmed = renameDraft.trim().slice(0, MAX_PROJECT_NAME_LENGTH);
    if (trimmed && id !== SOCIAL_PROJECT_ID) {
      setProjectsState((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === id ? { ...p, name: trimmed } : p
        ),
      }));
    }
    setRenamingId(null);
  }

  function deleteProject(project: BulkProject) {
    if (regular.length <= 1) return;
    if (
      !window.confirm(
        `Delete "${project.name}"? This cannot be undone.`
      )
    ) {
      return;
    }
    // Someone else may have deleted the others since: the last one stays.
    setFull(false);
    setProjectsState((prev) => withoutProject(prev, project.id));
  }

  return (
    <>
      <Header
        title="UTM Builder"
        subtitle="Build multiple UTM URLs at once"
        onExport={handleExport}
        onSave={confirmSave}
      />
      <UtmTabs />
      <main className="flex-1 px-4 py-6 sm:px-6">
        <ViewerNotice />
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard
            label="Projects"
            value={String(projectCount)}
            sublabel={`Up to ${MAX_PROJECTS}, plus Social posts`}
          />
          <StatCard
            label="UTMs in This Project"
            value={String(utmsInProject)}
            sublabel={activeProject.name}
          />
          <StatCard
            label="Total UTMs"
            value={String(totalUtms)}
            sublabel="Across all projects"
          />
        </div>
        <Card>
          <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">
                {isSocial ? "Social posts" : "Bulk UTM Builder"}
              </h2>
              <p className="mt-1 text-sm text-zinc-500">
                {isSocial
                  ? "The tagged links of posts marked as posted in Content, and rows you add for posts made elsewhere"
                  : "Build multiple UTM URLs at once using spreadsheet-style input"}
              </p>
              {/* Viewers' saves are refused: ViewerNotice says so instead. */}
              {canDraft && <SaveStatusLine status={save.status} onRetry={save.retry} />}
              {full && (
                <p role="alert" className="mt-2 max-w-xl rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  {BULK_FULL}
                </p>
              )}
            </div>
            <div data-tour="bulk-toolbar" className="flex flex-wrap items-center gap-2">
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((open) => !open)}
                  className="flex min-w-40 items-center justify-between gap-2 rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {isSocial && <Megaphone size={14} className="shrink-0 text-green-600" aria-hidden />}
                    <span className="truncate">{activeProject.name}</span>
                  </span>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 transition-transform ${
                      menuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
                {menuOpen && (
                  <div className="absolute left-0 top-full z-20 mt-2 w-64 rounded-md border border-zinc-200 bg-white p-1 shadow-lg">
                    <ul className="max-h-64 overflow-y-auto">
                      {regular.map((project) => {
                        const isActive = project.id === activeProject.id;
                        const isRenaming = renamingId === project.id;
                        return (
                          <li
                            key={project.id}
                            className="flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-zinc-50"
                          >
                            {isRenaming ? (
                              <input
                                autoFocus
                                className="min-w-0 flex-1 rounded border border-green-500 px-2 py-1 text-sm text-zinc-900 focus:outline-none"
                                value={renameDraft}
                                maxLength={MAX_PROJECT_NAME_LENGTH}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") commitRename(project.id);
                                  if (e.key === "Escape") setRenamingId(null);
                                }}
                                onBlur={() => commitRename(project.id)}
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => switchProject(project.id)}
                                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm"
                              >
                                <Check
                                  size={14}
                                  className={
                                    isActive ? "text-green-600" : "text-transparent"
                                  }
                                />
                                <span
                                  className={`truncate ${
                                    isActive
                                      ? "font-medium text-green-700"
                                      : "text-zinc-700"
                                  }`}
                                >
                                  {project.name}
                                </span>
                              </button>
                            )}
                            {!isRenaming && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startRename(project)}
                                  aria-label="Rename project"
                                  className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteProject(project)}
                                  disabled={regular.length <= 1}
                                  aria-label="Delete project"
                                  className="shrink-0 rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-zinc-400"
                                >
                                  <X size={14} />
                                </button>
                              </>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    <div className="mt-1 border-t border-zinc-100 pt-1">
                      <button
                        type="button"
                        onClick={() => switchProject(SOCIAL_PROJECT_ID)}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm hover:bg-zinc-50"
                      >
                        <Megaphone
                          size={14}
                          className={isSocial ? "text-green-600" : "text-zinc-400"}
                          aria-hidden
                        />
                        <span
                          className={`min-w-0 flex-1 truncate ${
                            isSocial ? "font-medium text-green-700" : "text-zinc-700"
                          }`}
                        >
                          Social posts
                        </span>
                        <span className="shrink-0 text-xs text-zinc-400">
                          {socialCount} link{socialCount === 1 ? "" : "s"}
                        </span>
                      </button>
                    </div>
                    <div className="mt-1 border-t border-zinc-100 pt-1">
                      <button
                        type="button"
                        onClick={createProject}
                        disabled={regular.length >= MAX_PROJECTS}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm font-medium text-green-700 hover:bg-green-50 disabled:cursor-not-allowed disabled:text-zinc-400 disabled:hover:bg-transparent"
                      >
                        <Plus size={14} />
                        {regular.length >= MAX_PROJECTS
                          ? `Maximum of ${MAX_PROJECTS} projects.`
                          : "Create Project"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={addRow}
                className="flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
              >
                <Plus size={16} />
                Add Row
              </button>
              <button
                type="button"
                onClick={() => {
                  setImportOpen((open) => !open);
                  setLastImport(null);
                }}
                aria-expanded={importOpen}
                className="flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
              >
                <Import size={16} />
                Import
              </button>
              <button
                type="button"
                onClick={clearAll}
                disabled={rows.length === 0}
                className="rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
              >
                Clear All
              </button>
              <button
                type="button"
                onClick={copyAll}
                disabled={projectUrls.length === 0}
                className="flex items-center gap-1.5 rounded-md bg-gradient-to-r from-violet-600 to-purple-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:from-violet-700 hover:to-purple-700 disabled:opacity-40"
              >
                <Copy size={16} />
                {copiedAll ? "Copied!" : "Copy All URLs"}
              </button>
              <button
                type="button"
                onClick={shareProject}
                disabled={sharing}
                className="flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-60"
              >
                <Share2 size={16} />
                {sharing ? "Creating…" : "Share"}
              </button>
            </div>
          </div>

          {importOpen && (
            <ImportPanel
              projectName={activeProject.name}
              social={isSocial}
              rows={rows}
              contentLinks={contentLinks}
              options={options}
              onAdd={importRows}
              onClose={() => setImportOpen(false)}
            />
          )}
          {lastImport && (
            <div
              role="status"
              className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800"
            >
              <Check size={15} className="shrink-0" aria-hidden />
              <span>
                Added {lastImport.ids.length} row
                {lastImport.ids.length === 1 ? "" : "s"} to {lastImport.projectName}.
              </span>
              <button
                type="button"
                onClick={undoImport}
                className="font-medium text-green-900 underline hover:no-underline"
              >
                Undo
              </button>
              <button
                type="button"
                onClick={() => setLastImport(null)}
                aria-label="Dismiss"
                className="ml-auto rounded p-0.5 text-green-700 hover:bg-green-100"
              >
                <X size={14} />
              </button>
            </div>
          )}
          {shareError && (
            <p className="mb-4 text-sm text-red-600">{shareError}</p>
          )}
          {shareUrl && (
            <div className="mb-4 rounded-md border border-green-200 bg-green-50 p-3">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-medium text-green-800">
                <LinkIcon size={14} />
                Share link: anyone you send this to will sign in to view and
                import a copy.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  readOnly
                  value={shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm text-zinc-700"
                />
                <button
                  type="button"
                  onClick={copyShareUrl}
                  className="flex shrink-0 items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
                >
                  {shareCopied ? <Check size={15} /> : <Copy size={15} />}
                  {shareCopied ? "Copied!" : "Copy link"}
                </button>
              </div>
            </div>
          )}

          <div data-tour="bulk-table" className="overflow-x-auto">
            {isSocial ? (
              <SocialPostsTable
                posts={posts}
                loading={!content.links && !content.error}
                error={content.error}
                onRetry={content.reload}
                rows={rows}
                options={options}
                taken={taken}
                copiedId={copiedId}
                onCopyUrl={copyUrl}
                onUpdate={updateRow}
                onDelete={deleteRow}
                projects={regular}
                onCopyTo={copyPostTo}
              />
            ) : (
              <>
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-zinc-200 text-left text-xs font-medium text-zinc-500">
                      <th className="px-2 py-2">Website URL</th>
                      <th className="px-2 py-2">UTM Source</th>
                      <th className="px-2 py-2">UTM Medium</th>
                      <th className="px-2 py-2">UTM Campaign</th>
                      <th className="px-2 py-2">UTM Content</th>
                      <th className="px-2 py-2">Generated URL</th>
                      <th className="px-2 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const draftQuery = canDraft ? draftPostQuery(row) : null;
                      return (
                        <tr
                          key={row.id}
                          className="border-b border-zinc-100 align-top"
                        >
                          <RowInputCells
                            row={row}
                            options={options}
                            reused={reusesPostContent(row, taken)}
                            onChange={(patch) => updateRow(row.id, patch)}
                          />
                          <LinkCell
                            url={row.generatedUrl}
                            copied={copiedId === row.id}
                            onCopy={() => copyUrl(row.id, row.generatedUrl)}
                          />
                          <td className="px-2 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              {draftQuery && (
                                <Link
                                  href={to(`/content?${draftQuery}`)}
                                  title="Write a LinkedIn or Facebook post for this page in Content"
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-zinc-200 px-2 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                                >
                                  <SquarePen size={14} aria-hidden />
                                  Draft a post
                                </Link>
                              )}
                              <button
                                type="button"
                                onClick={() => deleteRow(row.id)}
                                aria-label="Delete row"
                                className="rounded-md border border-zinc-200 p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length === 0 && (
                  <p className="py-8 text-center text-sm text-zinc-400">
                    No rows yet. Click &ldquo;Add Row&rdquo; or &ldquo;Import&rdquo; to get started.
                  </p>
                )}
              </>
            )}
          </div>
        </Card>
      </main>
    </>
  );
}
