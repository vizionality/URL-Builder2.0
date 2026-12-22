// The look every email shares: the logo block, the card and its colors. Pure; lib/notifications.ts (the daily email)
// and lib/trial-reminder.ts build theirs with it.

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
// The app's brand mint (globals.css green-600 / 700 / 800): the logo block as in the sidebar, then a deeper
// shade for buttons and links so their text stays readable.
export const BRAND = "#12b795";
export const BUTTON = "#0f9a7f";
export const LINK = "#0c7a65";
export const INK = "#18181b";
export const MUTED = "#71717a";
export const BODY = "#52525b";
export const LINE = "#e4e4e7";

export function a(href: string, label: string, style: string): string {
  return `<a href="${escapeHtml(href)}" target="_blank" style="${style}">${escapeHtml(label)}</a>`;
}

export function button(href: string, label: string): string {
  return a(href, label, `display:inline-block;margin:2px 8px 0 0;padding:7px 12px;border-radius:8px;background:${BUTTON};color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;`);
}

// A whole email: `rows` are finished <tr> rows and `footer` is finished HTML; the rest is plain text, escaped here.
export function emailPage(p: { title: string; kicker: string; heading: string; rows: string[]; footer: string }): string {
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light only">',
    `<title>${escapeHtml(p.title)}</title></head>`,
    `<body style="margin:0;padding:0;background:#f4f4f5;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f4f5;"><tr><td align="center" style="padding:24px 12px;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:12px;font-family:${FONT};color:${INK};">`,
    `<tr><td style="padding:20px 24px;">`,
    `<span style="display:inline-block;padding:5px 10px;border-radius:8px;background:${BRAND};color:#ffffff;font-size:14px;font-weight:700;">VizionIQ</span>`,
    `<div style="margin-top:14px;font-size:13px;line-height:18px;color:${MUTED};">${escapeHtml(p.kicker)}</div>`,
    `<div style="margin-top:4px;font-size:19px;line-height:26px;font-weight:600;color:${INK};">${escapeHtml(p.heading)}</div>`,
    `</td></tr>`,
    ...p.rows,
    `<tr><td style="padding:16px 24px;border-top:1px solid ${LINE};font-size:12px;line-height:18px;color:${MUTED};">${p.footer}</td></tr>`,
    "</table></td></tr></table></body></html>",
  ].join("\n");
}
