import type { ActionEmailInput } from "./email-types";

const BRAND = "#105fd9";
const FONT = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderActionEmail(input: ActionEmailInput): string {
  const { preheader, heading, paragraphs, buttonLabel, url, footnote, webUrl, details } = input;
  const base = webUrl?.replace(/\/+$/, "");
  const logo = base
    ? `<img src="${escapeHtml(base)}/logo.png" alt="Shipyard" height="40" style="display:block;height:40px;width:auto;border:0;margin:0 0 20px;">`
    : "";
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:26px;color:#5b6472;">${escapeHtml(p)}</p>`)
    .join("");
  const pre = details
    ? `<pre style="margin:0 0 24px;padding:14px 16px;background:#f3f5f9;border-radius:8px;font-family:Menlo,Consolas,monospace;font-size:12px;line-height:18px;color:#2b3340;white-space:pre-wrap;word-break:break-all;">${escapeHtml(details)}</pre>`
    : "";
  const button =
    buttonLabel && url
      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr><td align="center" bgcolor="${BRAND}" style="border-radius:10px;background:${BRAND};"><a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:10px;">${escapeHtml(buttonLabel)}</a></td></tr></table>` +
        `<p style="margin:0 0 4px;font-size:13px;line-height:20px;color:#7a8494;">Button not working? Copy and paste this link</p>` +
        `<p style="margin:0 0 24px;font-size:13px;line-height:20px;word-break:break-all;"><a href="${escapeHtml(url)}" style="color:${BRAND};">${escapeHtml(url)}</a></p>`
      : "";
  const note = footnote
    ? `<hr style="border:0;border-top:1px solid #e6e9ef;margin:0 0 16px;"><p style="margin:0;font-size:13px;line-height:20px;color:#7a8494;">${escapeHtml(footnote)}</p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:#eef2fb;font-family:${FONT};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef2fb;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border-radius:16px;box-shadow:0 4px 24px rgba(16,95,217,0.08);"><tr><td style="padding:36px 36px 32px;font-family:${FONT};">
${logo}<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;"><tr><td width="48" height="4" bgcolor="${BRAND}" style="width:48px;height:4px;line-height:4px;font-size:0;background:${BRAND};border-radius:2px;">&nbsp;</td></tr></table>
<h1 style="margin:0 0 16px;font-size:26px;line-height:32px;font-weight:bold;color:#111827;">${escapeHtml(heading)}</h1>
${body}${pre}${button}${note}
</td></tr></table>
<p style="margin:16px 0 0;font-size:12px;line-height:18px;color:#7a8494;font-family:${FONT};">Shipyard</p>
</td></tr></table>
</body></html>`;
}
