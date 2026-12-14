// Rows to delimited text (comma CSV, or tab-separated for Google Ads Editor)
// and downloading files from the browser.
export function toCsv(
  rows: Record<string, string>[],
  // keepText: write each cell as it is, for a file another app imports (an
  // apostrophe would end up in an ad's text), not one opened in a spreadsheet.
  opts: { delimiter?: string; newline?: string; keepText?: boolean } = {}
): string {
  if (rows.length === 0) return "";
  const delimiter = opts.delimiter ?? ",";
  const newline = opts.newline ?? "\n";
  const headers = Object.keys(rows[0]);
  const escape = (value: string) => {
    // Neutralize spreadsheet formula injection: a cell starting with any of
    // these is executed as a formula by Excel/Sheets. Prefix with a single
    // quote so the value is treated as text.
    let safe = value;
    if (!opts.keepText && /^[=+\-@\t\r]/.test(safe)) {
      safe = `'${safe}`;
    }
    // Quote when the value contains the delimiter, a quote, or a line break
    // (including a lone carriage return, which parsers treat as a row break).
    if (safe.includes(delimiter) || /["\n\r]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  };
  const lines = [headers.join(delimiter)];
  for (const row of rows) {
    lines.push(headers.map((header) => escape(row[header] ?? "")).join(delimiter));
  }
  return lines.join(newline);
}

// Text as UTF-16 little-endian with its byte order mark: the "Unicode Text"
// that Google Ads Editor reads.
export function utf16Le(text: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(2 + text.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[3 + i * 2] = code >> 8;
  }
  return out;
}

export function downloadFile(filename: string, data: BlobPart, type: string) {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadCsv(filename: string, rows: Record<string, string>[]) {
  downloadFile(filename, toCsv(rows), "text/csv;charset=utf-8;");
}
