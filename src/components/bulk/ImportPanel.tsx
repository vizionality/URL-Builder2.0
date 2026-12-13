"use client";

// The Bulk Builder's Import: paste tagged links or rows copied from a
// spreadsheet, or choose a CSV file, see what would be added to the open
// project, and add the new rows (lib/bulk-import.ts reads them).
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { FileUp, Info, X } from "lucide-react";
import {
  MAX_IMPORT_CHARS,
  MAX_IMPORT_ROWS,
  newOptionsText,
  optionsAfterImport,
  planImport,
  readImport,
  skippedText,
  type ImportNote,
  type ImportRow,
} from "@/lib/bulk-import";
import { localToday } from "@/lib/dates";
import type { BulkRow, UtmOptions } from "@/lib/types";

// Rows shown before adding, and lines listed with a problem or a note.
const ROWS_SHOWN = 5;
const NOTES_SHOWN = 20;

const PLACEHOLDER = [
  "https://example.com/?utm_source=facebook&utm_medium=social&utm_campaign=spring_sale",
  "https://example.com/shop?utm_source=newsletter&utm_medium=email&utm_campaign=spring_sale&utm_content=hero",
].join("\n");

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function NoteList({ title, notes, tone }: { title: string; notes: ImportNote[]; tone: "problem" | "warning" }) {
  if (!notes.length) return null;
  return (
    <div className="mt-3">
      <p className={`text-xs font-medium ${tone === "problem" ? "text-red-800" : "text-amber-800"}`}>{title}</p>
      <ul className="mt-1 space-y-1 text-xs">
        {notes.slice(0, NOTES_SHOWN).map((n, i) => (
          <li key={`${n.line}:${i}`} className="flex flex-wrap gap-x-1.5">
            <span className="font-medium text-zinc-700">Line {n.line}:</span>
            <span className={tone === "problem" ? "text-red-700" : "text-amber-700"}>{n.reason}</span>
            <code className="break-all text-zinc-500">{n.text}</code>
          </li>
        ))}
      </ul>
      {notes.length > NOTES_SHOWN && <p className="mt-1 text-xs text-zinc-500">and {notes.length - NOTES_SHOWN} more</p>}
    </div>
  );
}

export function ImportPanel({
  projectName,
  social,
  rows,
  contentLinks,
  options,
  onAdd,
  onClose,
}: {
  projectName: string;
  // Social posts keeps each row's Posted date and post link.
  social: boolean;
  // The project's rows, and (Social posts) the links there from Content, which
  // are skipped.
  rows: BulkRow[];
  contentLinks: string[];
  options: UtmOptions;
  // Adds the rows; gives back why it couldn't, or null.
  onAdd: (rows: ImportRow[]) => string | null;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const today = localToday();

  // Read after typing settles, so a long paste doesn't slow the typing.
  const typed = useDeferredValue(text);
  const read = useMemo(() => readImport(typed, { today, social }), [typed, today, social]);
  const plan = useMemo(() => planImport(read.rows, rows, contentLinks), [read.rows, rows, contentLinks]);
  const optionsText = useMemo(() => newOptionsText(options, optionsAfterImport(options, plan.add)), [options, plan.add]);
  const skipped = skippedText(plan);
  const hasDates = plan.add.some((r) => r.date);
  const hasPostLinks = social && plan.add.some((r) => r.postUrl);
  const count = plan.add.length;
  const help = `Paste tagged links, one per line, or rows copied from a spreadsheet with their header row, or choose a CSV file. Columns it reads: Link (the whole tagged link) or Website URL, UTM Source, UTM Medium, UTM Campaign, ${
    social ? "UTM Content, Posted and Post link" : "UTM Content and a date (when the link was built)"
  }.`;

  function chooseFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setFileError(null);
    if (/\.(xlsx|xlsm|xls|numbers|ods)$/i.test(file.name)) {
      setFileError("That's a spreadsheet file. Download or save it as CSV, then choose the CSV file.");
      return;
    }
    if (file.size > MAX_IMPORT_CHARS) {
      setFileError(`That file is too large. Import up to ${MAX_IMPORT_ROWS} rows at a time.`);
      return;
    }
    file.text().then(
      (t) => {
        setText(t);
        setFileName(file.name);
        setAddError(null);
      },
      () => setFileError("Couldn't read that file.")
    );
  }

  function add() {
    if (!count) return;
    setAddError(onAdd(plan.add));
  }

  return (
    <section aria-label="Import" className="mb-4 rounded-md border border-zinc-200 bg-zinc-50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-zinc-900">Import into {projectName}</h3>
          <p className="mt-1 text-xs leading-5 text-zinc-500">{help}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close import"
          className="shrink-0 rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
        >
          <X size={16} />
        </button>
      </div>

      <textarea
        autoFocus
        aria-label="Links or rows to import"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setAddError(null);
          if (!e.target.value) setFileName(null);
        }}
        placeholder={PLACEHOLDER}
        rows={6}
        spellCheck={false}
        className="mt-3 block w-full resize-y rounded-md border border-zinc-200 bg-white px-3 py-2 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500"
      />
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
          aria-label="CSV file to import"
          onChange={chooseFile}
          className="sr-only"
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
        >
          <FileUp size={15} />
          Choose CSV file
        </button>
        {fileName && <span className="break-all text-xs text-zinc-500">Loaded {fileName}</span>}
        {fileError && <span className="text-xs text-red-700">{fileError}</span>}
      </div>

      {read.error ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {read.error}
        </p>
      ) : (
        typed.trim() && (
          <div className="mt-4">
            <p role="status" className="text-sm text-zinc-700">
              <span className="font-semibold text-zinc-900">{plural(count, "new row")} to add</span>
              {skipped && <span>. Skipped: {skipped}</span>}
              {read.problems.length > 0 && <span>. {plural(read.problems.length, "line")} can&apos;t be imported</span>}.
            </p>
            {plan.overLimit > 0 && (
              <p className="mt-1 text-xs text-amber-800">
                {plural(plan.overLimit, "more new row")} {plan.overLimit === 1 ? "is" : "are"} past the {MAX_IMPORT_ROWS} added
                at a time. Import the same links again afterwards to add {plan.overLimit === 1 ? "it" : "them"}.
              </p>
            )}
            {read.info.map((line) => (
              <p key={line} className="mt-1 flex items-start gap-1.5 text-xs text-zinc-600">
                <Info size={13} className="mt-0.5 shrink-0 text-zinc-400" aria-hidden />
                {line}
              </p>
            ))}

            {count > 0 && (
              <>
                <div className="mt-3 overflow-x-auto rounded-md border border-zinc-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-zinc-50 text-zinc-500">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">Line</th>
                        <th className="px-2 py-1.5 font-medium">Website URL</th>
                        <th className="px-2 py-1.5 font-medium">Source</th>
                        <th className="px-2 py-1.5 font-medium">Medium</th>
                        <th className="px-2 py-1.5 font-medium">Campaign</th>
                        <th className="px-2 py-1.5 font-medium">Content</th>
                        {hasDates && <th className="px-2 py-1.5 font-medium">{social ? "Posted" : "Built"}</th>}
                        {hasPostLinks && <th className="px-2 py-1.5 font-medium">Post link</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {plan.add.slice(0, ROWS_SHOWN).map((r) => (
                        <tr key={r.line} className="border-t border-zinc-100 align-top text-zinc-700">
                          <td className="px-2 py-1.5 text-zinc-400">{r.line}</td>
                          <td className="min-w-40 max-w-72 break-all px-2 py-1.5">{r.baseUrl}</td>
                          <td className="px-2 py-1.5">{r.source}</td>
                          <td className="px-2 py-1.5">{r.medium}</td>
                          <td className="px-2 py-1.5">{r.campaign}</td>
                          <td className="px-2 py-1.5">{r.content || "-"}</td>
                          {hasDates && <td className="whitespace-nowrap px-2 py-1.5">{r.date ?? "-"}</td>}
                          {hasPostLinks && <td className="min-w-40 max-w-72 break-all px-2 py-1.5">{r.postUrl ?? "-"}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {count > ROWS_SHOWN && <p className="mt-1 text-xs text-zinc-500">and {count - ROWS_SHOWN} more</p>}
              </>
            )}

            <NoteList
              tone="problem"
              title="These lines can't be imported. Fix them above to add them too:"
              notes={read.problems}
            />
            <NoteList tone="warning" title="Added without something on their line:" notes={read.warnings} />
            {optionsText && (
              <p className="mt-3 text-xs text-zinc-600">
                Adds {optionsText} to UTM Options, so the dropdowns show them.
              </p>
            )}
          </div>
        )
      )}

      {addError && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {addError}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={add}
          disabled={!count || !!read.error}
          className="rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-green-700 disabled:opacity-40"
        >
          {count ? `Add ${plural(count, "row")}` : "Add rows"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
        >
          Cancel
        </button>
      </div>
    </section>
  );
}
