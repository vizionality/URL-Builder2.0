"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FolderPlus, ChevronDown, Check } from "lucide-react";
import { Header } from "@/components/Header";
import { Card } from "@/components/Card";
import { UtmTabs } from "@/components/UtmTabs";
import { ViewerNotice } from "@/components/ViewerNotice";
import { buildUtmUrl } from "@/lib/utm";
import { utmTemplates, templatePlatformOrder } from "@/lib/utmTemplates";
import { TemplatePicker } from "@/components/TemplatePicker";
import { useBulkProjects, useUtmOptions } from "@/lib/storage";
import { withOptionValues, withRowsAdded } from "@/lib/bulk-rows";
import { BULK_FULL, saveRoom } from "@/lib/bulk-import";
import { SOCIAL_PROJECT_ID, regularProjects, socialProject, withProjectRows } from "@/lib/social-posts";
import { localToday } from "@/lib/dates";
import type { BulkRow } from "@/lib/types";
import { copyText } from "@/lib/clipboard";

const inputClass =
  "w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500";

const labelClass = "block text-sm font-medium text-zinc-700 mb-1";

export default function Home() {
  const [baseUrl, setBaseUrl] = useState("");
  const [source, setSource] = useState("");
  const [medium, setMedium] = useState("");
  const [campaign, setCampaign] = useState("");
  const [content, setContent] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [copied, setCopied] = useState(false);

  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [addedTo, setAddedTo] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const projectMenuRef = useRef<HTMLDivElement>(null);

  const [projectsState, setProjectsState] = useBulkProjects();
  const [, setOptions] = useUtmOptions();

  const result = useMemo(
    () => buildUtmUrl({ baseUrl, source, medium, campaign, content }),
    [baseUrl, source, medium, campaign, content]
  );

  const hasInput =
    baseUrl.trim() ||
    source.trim() ||
    medium.trim() ||
    campaign.trim() ||
    content.trim();

  // Add any chosen source/medium/campaign values to UTM Options so they
  // populate (and prefill) the Bulk Builder dropdowns instead of showing blank.
  function ensureOptions(
    nextSource: string,
    nextMedium: string,
    nextCampaign: string
  ) {
    setOptions((prev) =>
      withOptionValues(prev, { source: nextSource, medium: nextMedium, campaign: nextCampaign })
    );
  }

  function handleTemplateChange(id: string) {
    setTemplateId(id);
    const template = utmTemplates.find((t) => t.id === id);
    if (!template) return;
    // Only overwrite utm_* fields; preserve any Website URL already typed.
    setSource(template.source);
    setMedium(template.medium);
    setContent(template.content ?? "");
    if (template.campaign) {
      setCampaign(template.campaign);
    }
    // Auto-add the template's values so the Bulk Builder dropdowns include them.
    ensureOptions(template.source, template.medium, template.campaign ?? "");
  }

  function handleClear() {
    setBaseUrl("");
    setSource("");
    setMedium("");
    setCampaign("");
    setContent("");
    setTemplateId("");
  }

  async function handleCopy() {
    if (!result.ok) return;
    if (await copyText(result.url, "Copy this URL:")) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  }

  function addToProject(projectId: string, projectName: string) {
    if (!result.ok) return;
    const newRow: BulkRow = {
      id: crypto.randomUUID(),
      baseUrl: baseUrl.trim(),
      source: source.trim(),
      medium: medium.trim(),
      campaign: campaign.trim(),
      content: content.trim(),
      generatedUrl: result.url,
      builtAt: new Date().toISOString(),
      // Social posts rows say when the post went live: today, to change there.
      ...(projectId === SOCIAL_PROJECT_ID ? { postedAt: localToday() } : {}),
    };
    // Adds the row once, however often the change is applied.
    const add = (rows: BulkRow[]) => withRowsAdded(rows, [newRow]);
    setProjectMenuOpen(false);
    // Not when the client's data would be too large to save.
    if (saveRoom(projectsState, withProjectRows(projectsState, projectId, add), 1) !== null) {
      setAddedTo(null);
      setAddError(BULK_FULL);
      return;
    }
    setAddError(null);
    // Ensure the row's values exist in UTM Options so its Bulk Builder
    // dropdowns prefill instead of rendering blank.
    ensureOptions(source, medium, campaign);
    setProjectsState((prev) => withProjectRows(prev, projectId, add));
    setAddedTo(projectName);
    setTimeout(() => setAddedTo((name) => (name === projectName ? null : name)), 2000);
  }

  useEffect(() => {
    if (!projectMenuOpen) return;
    function handlePointerDown(e: MouseEvent) {
      if (
        projectMenuRef.current &&
        !projectMenuRef.current.contains(e.target as Node)
      ) {
        setProjectMenuOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setProjectMenuOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [projectMenuOpen]);

  return (
    <>
      <Header
        title="UTM Builder"
        subtitle="Build and customize your campaign tracking URLs"
      />
      <UtmTabs />
      <main className="flex-1 px-4 py-6 sm:px-6">
        <ViewerNotice />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card
            title="Build Your UTM URL"
            description="Fill in the required fields to generate a tagged URL."
          >
            <form data-tour="build-form" className="space-y-4" onSubmit={(e) => e.preventDefault()}>
              <div data-tour="template">
                <label className={labelClass} htmlFor="template">
                  Quick Template
                </label>
                <TemplatePicker
                  templates={utmTemplates}
                  platformOrder={templatePlatformOrder}
                  value={templateId}
                  onSelect={handleTemplateChange}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="baseUrl">
                  Website URL <span className="text-green-600">*</span>
                </label>
                <input
                  id="baseUrl"
                  className={inputClass}
                  type="text"
                  placeholder="https://example.com/landing"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="source">
                  UTM Source <span className="text-green-600">*</span>
                </label>
                <input
                  id="source"
                  className={inputClass}
                  type="text"
                  placeholder="google"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="medium">
                  UTM Medium <span className="text-green-600">*</span>
                </label>
                <input
                  id="medium"
                  className={inputClass}
                  type="text"
                  placeholder="cpc"
                  value={medium}
                  onChange={(e) => setMedium(e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="campaign">
                  UTM Campaign <span className="text-green-600">*</span>
                </label>
                <input
                  id="campaign"
                  className={inputClass}
                  type="text"
                  placeholder="spring_sale"
                  value={campaign}
                  onChange={(e) => setCampaign(e.target.value)}
                />
                <p className="mt-1 text-xs text-zinc-400">
                  Use lowercase letters, numbers, and underscores, e.g. spring_sale.
                </p>
              </div>

              <div>
                <label className={labelClass} htmlFor="content">
                  UTM Content
                </label>
                <input
                  id="content"
                  className={inputClass}
                  type="text"
                  placeholder="reel"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                />
              </div>

              <button
                type="button"
                onClick={handleClear}
                className="rounded-md border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
              >
                Clear Form
              </button>
            </form>
          </Card>

          <Card title="Generated UTM URL" dataTour="generated">
            {result.ok ? (
              <div className="space-y-3">
                <textarea
                  readOnly
                  rows={4}
                  className={`${inputClass} resize-none font-mono text-xs`}
                  value={result.url}
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="w-full rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700"
                >
                  {copied ? "Copied!" : "Copy URL"}
                </button>

                <div className="relative" ref={projectMenuRef}>
                  <button
                    type="button"
                    onClick={() => setProjectMenuOpen((open) => !open)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    <FolderPlus size={16} />
                    Add to Project
                    <ChevronDown
                      size={16}
                      className={`transition-transform ${
                        projectMenuOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {projectMenuOpen && (
                    <div className="absolute left-0 right-0 top-full z-20 mt-2 rounded-md border border-zinc-200 bg-white p-1 shadow-lg">
                      <p className="px-2 py-1.5 text-xs font-medium text-zinc-400">
                        Add this URL as a row in…
                      </p>
                      <ul className="max-h-64 overflow-y-auto">
                        {[...regularProjects(projectsState), socialProject(projectsState)].map((project) => (
                          <li
                            key={project.id}
                            className={project.id === SOCIAL_PROJECT_ID ? "mt-1 border-t border-zinc-100 pt-1" : undefined}
                          >
                            <button
                              type="button"
                              onClick={() => addToProject(project.id, project.name)}
                              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm text-zinc-700 hover:bg-green-50 hover:text-green-700"
                            >
                              <span className="truncate">{project.name}</span>
                              <span className="shrink-0 text-xs text-zinc-400">
                                {project.id === SOCIAL_PROJECT_ID
                                  ? "Posted today"
                                  : `${project.rows.length} row${project.rows.length === 1 ? "" : "s"}`}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {addedTo && (
                  <p className="flex items-center justify-center gap-1.5 text-sm font-medium text-green-600">
                    <Check size={14} />
                    Added to {addedTo}
                  </p>
                )}
                {addError && (
                  <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-center text-sm text-amber-800">
                    {addError}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex min-h-32 items-center justify-center rounded-md border border-dashed border-zinc-200 px-4 py-8 text-center text-sm text-zinc-400">
                {hasInput
                  ? result.error
                  : "Fill in the required fields to generate your UTM URL"}
              </div>
            )}
          </Card>
        </div>
      </main>
    </>
  );
}
