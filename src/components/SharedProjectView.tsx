"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Check, FolderPlus } from "lucide-react";
import { Card } from "@/components/Card";
import { MAX_PROJECTS, useBulkProjects } from "@/lib/storage";
import { rowContent } from "@/lib/bulk-rows";
import { saveRoom } from "@/lib/bulk-import";
import { regularProjects, withNewProject } from "@/lib/social-posts";
import type { BulkRow } from "@/lib/types";
import { copyText } from "@/lib/clipboard";

export function SharedProjectView({
  name,
  rows,
}: {
  name: string;
  rows: BulkRow[];
}) {
  const router = useRouter();
  const [projectsState, setProjectsState] = useBulkProjects();
  const [copiedAll, setCopiedAll] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const urls = rows.map((r) => r.generatedUrl).filter(Boolean);

  async function copyAll() {
    if (urls.length === 0) return;
    if (await copyText(urls.join("\n"), "Copy these URLs:")) {
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1500);
    }
  }

  function importCopy() {
    setImportError(null);
    if (regularProjects(projectsState).length >= MAX_PROJECTS) {
      setImportError(
        `You already have the maximum of ${MAX_PROJECTS} projects. Delete one, then import.`
      );
      return;
    }
    const newId = crypto.randomUUID();
    const newProject = {
      id: newId,
      name: `${name} (shared)`,
      rows: rows.map((r) => ({ ...r, id: crypto.randomUUID(), content: rowContent(r) })),
    };
    // Not when the client's data would be too large to save to the account.
    const room = saveRoom(projectsState, withNewProject(projectsState, newProject, MAX_PROJECTS), newProject.rows.length);
    if (room !== null) {
      setImportError(
        room > 0
          ? `That's more than this client's Bulk Builder can save: about ${room} of these rows fit. Delete rows you no longer need, then import.`
          : "This client's Bulk Builder is full. Delete rows you no longer need, then import."
      );
      return;
    }
    // Applied again to the team's latest copy when it's saved, so the limit is
    // checked there too (and the project is added once).
    setProjectsState((prev) => withNewProject(prev, newProject, MAX_PROJECTS));
    router.push("/bulk");
  }

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-zinc-900">{name}</h2>
          <p className="mt-1 text-sm text-zinc-500">
            {rows.length} row{rows.length === 1 ? "" : "s"} · read-only
          </p>
          {importError && (
            <p className="mt-2 text-sm text-red-600">{importError}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copyAll}
            disabled={urls.length === 0}
            className="flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
          >
            {copiedAll ? <Check size={16} /> : <Copy size={16} />}
            {copiedAll ? "Copied!" : "Copy All URLs"}
          </button>
          <button
            type="button"
            onClick={importCopy}
            className="flex items-center gap-1.5 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700"
          >
            <FolderPlus size={16} />
            Import into my Bulk Builder
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-zinc-200 text-left text-xs font-medium text-zinc-500">
              <th className="px-2 py-2">Website URL</th>
              <th className="px-2 py-2">UTM Source</th>
              <th className="px-2 py-2">UTM Medium</th>
              <th className="px-2 py-2">UTM Campaign</th>
              <th className="px-2 py-2">UTM Content</th>
              <th className="px-2 py-2">Generated URL</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-2 py-8 text-center text-sm text-zinc-400"
                >
                  This shared project has no rows.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-b border-zinc-100 align-top">
                  <td className="px-2 py-3 text-zinc-700">{row.baseUrl || "-"}</td>
                  <td className="px-2 py-3 text-zinc-700">{row.source || "-"}</td>
                  <td className="px-2 py-3 text-zinc-700">{row.medium || "-"}</td>
                  <td className="px-2 py-3 text-zinc-700">{row.campaign || "-"}</td>
                  <td className="px-2 py-3 text-zinc-700">{rowContent(row) || "-"}</td>
                  <td className="px-2 py-3">
                    <code className="block break-all rounded-md bg-zinc-100 px-2.5 py-1.5 font-mono text-xs text-zinc-600">
                      {row.generatedUrl || "-"}
                    </code>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
