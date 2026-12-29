import { readFileSync } from 'fs';

// ─── Shared look of every MarineStockHub email ──────────────────────────────────
// White header with the logo, optional navy title band, content, common footer.
// Table layout with inline CSS so Gmail, Outlook and Apple Mail show it the same way.

// Address used for links in emails. A localhost address left in the live server's settings is
// ignored, because it only opens on the developer's own computer. RENDER is set by the host.
const isLive = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
const isLocal = (url) => /^(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?=[:/]|$)/i.test(url);
const siteUrl = (value, fallback) => {
  const url = String(value || '').trim().replace(/\/+$/, '');
  return !url || (isLive && isLocal(url)) ? fallback : url;
};
export const BASE_URL = siteUrl(process.env.BASE_URL, 'https://marinestockhub.com');
// Lets development point at the Vite server (e.g. http://localhost:5173)
export const FRONTEND_URL = siteUrl(process.env.FRONTEND_URL, BASE_URL);
const FONT = "'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const LOGO_CID = 'marinestockhub-logo';

// The logo travels inside the mail: it needs no public URL and shows without "display images".
// It has a white background because its navy lettering would vanish in dark mode.
let logoAttachment = null;
try {
  logoAttachment = {
    filename: 'marinestockhub.png',
    content: readFileSync(new URL('../assets/email-logo.png', import.meta.url)).toString('base64'),
    encoding: 'base64',
    contentType: 'image/png',
    contentDisposition: 'inline',
    cid: LOGO_CID,        // nodemailer
    contentId: LOGO_CID,  // Resend
  };
} catch (err) {
  console.error('Email logo not found, emails will show the name instead:', err.message);
}

// Adds the logo file to mails whose HTML shows it
export function withLogo(mailOptions) {
  if (!logoAttachment || !mailOptions.html?.includes(`cid:${LOGO_CID}`)) return mailOptions;
  return { ...mailOptions, attachments: [...(mailOptions.attachments || []), logoAttachment] };
}

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export const textToHtml = (value) => escapeHtml(value).replace(/\r?\n/g, '<br>');

export const sectionTitle = (text) =>
  `<p style="margin:22px 0 8px 0;font-size:12px;font-weight:700;color:#062856;text-transform:uppercase;letter-spacing:0.8px;">${escapeHtml(text)}</p>`;

// Label / value rows
export const detailsTable = (rows) => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 14px 0;">
    ${rows.map(([label, value]) => `
    <tr>
      <td width="36%" style="padding:9px 12px;border:1px solid #dbe3ec;background-color:#f5f8fb;font-size:13px;font-weight:600;color:#475569;vertical-align:top;">${escapeHtml(label)}</td>
      <td style="padding:9px 12px;border:1px solid #dbe3ec;font-size:14px;color:#0f172a;vertical-align:top;word-break:break-word;">${textToHtml(value)}</td>
    </tr>`).join('')}
  </table>`;

export const button = (label, url) => `
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 10px 0;">
    <tr><td style="background-color:#0b5cab;border-radius:8px;">
      <a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 30px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">${escapeHtml(label)}</a>
    </td></tr>
  </table>`;

// Text typed by a person. Runs of "Label: value" lines become a table and "--- TITLE ---" a heading;
// everything else is shown as written.
export function messageToHtml(text) {
  const blocks = [];
  const add = (type, item) => {
    if (blocks.at(-1)?.type === type) blocks.at(-1).items.push(item);
    else blocks.push({ type, items: [item] });
  };
  for (const line of String(text ?? '').trim().split(/\r?\n/)) {
    const title = line.match(/^-{3,}\s*(\S.*?)\s*-{3,}$/);
    const row = line.match(/^(?:-\s+)?([A-Za-z][^:(]{0,39}):\s+(\S.*)$/);
    if (title) add('title', title[1]);
    else if (row) add('rows', { line, cells: [row[1], row[2]] });
    else add('text', line);
  }
  return blocks.map(({ type, items }) => {
    if (type === 'title') return items.map(sectionTitle).join('');
    if (type === 'rows' && items.length > 1) return detailsTable(items.map(i => i.cells));
    const plain = items.map(i => (type === 'rows' ? i.line : i)).join('\n').trim();
    return plain ? `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.65;">${textToHtml(plain)}</p>` : '';
  }).join('');
}

// `band` ({ title, lines }) is the navy strip under the logo. `preheader` is the grey text inboxes
// show next to the subject. Everything except `content` is plain text and escaped here.
export function emailLayout({ title, preheader = '', band, content, footerNote, width = 600 }) {
  const logo = logoAttachment
    ? `<img src="cid:${LOGO_CID}" width="190" alt="MarineStockHub" style="display:block;width:190px;max-width:100%;height:auto;border:0;font-size:22px;font-weight:800;color:#062856;">`
    : '<span style="font-size:22px;font-weight:800;color:#062856;">MarineStock<span style="color:#ea580c;">Hub</span></span>';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <style>
    @media (max-width:600px){
      .msh-pad{padding-left:18px !important;padding-right:18px !important;}
      /* Wide item tables: one block per item, each value with its own label */
      .msh-items,.msh-items tbody,.msh-items tr,.msh-items td{display:block !important;width:auto !important;text-align:left !important;}
      .msh-items .msh-head{display:none !important;}
      .msh-items tr{border:1px solid #dbe3ec !important;margin:0 0 12px 0 !important;}
      .msh-items td{border:0 !important;padding:5px 12px !important;}
      .msh-label{display:inline !important;}
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#eef3f8;font-family:${FONT};color:#1e293b;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(String(preheader).replace(/\s+/g, ' ').trim().slice(0, 140))}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#eef3f8;">
    <tr><td align="center" style="padding:28px 12px;">
      <table role="presentation" width="${width}" cellpadding="0" cellspacing="0" style="width:100%;max-width:${width}px;background-color:#ffffff;border:1px solid #dbe3ec;border-radius:10px;overflow:hidden;font-family:${FONT};">
        <tr><td class="msh-pad" style="padding:20px 32px 16px 32px;background-color:#ffffff;">
          <a href="${escapeHtml(BASE_URL)}" style="text-decoration:none;">${logo}</a>
        </td></tr>
        <tr><td style="height:4px;line-height:4px;font-size:0;background-color:#f97316;">&nbsp;</td></tr>
        ${band ? `<tr><td class="msh-pad" style="padding:14px 32px;background-color:#062856;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
            <td style="font-size:17px;font-weight:700;color:#ffffff;">${escapeHtml(band.title)}</td>
            <td align="right" style="font-size:13px;line-height:1.5;color:#dbeafe;">${(band.lines || []).filter(Boolean).map(escapeHtml).join('<br>')}</td>
          </tr></table>
        </td></tr>` : ''}
        <tr><td class="msh-pad" style="padding:28px 32px 26px 32px;font-size:15px;line-height:1.65;color:#1e293b;">
          ${content}
        </td></tr>
        <tr><td class="msh-pad" style="padding:18px 32px;background-color:#f5f8fb;border-top:1px solid #dbe3ec;text-align:center;font-size:12px;line-height:1.6;color:#5b6b80;">
          ${footerNote ? `${escapeHtml(footerNote)}<br>` : ''}
          <strong style="color:#062856;">MarineStockHub</strong> · Maritime Spare Parts Marketplace<br>
          <a href="${escapeHtml(BASE_URL)}" style="color:#0b5cab;text-decoration:none;">${escapeHtml(BASE_URL.replace(/^https?:\/\//, ''))}</a> · © ${new Date().getFullYear()} MarineStockHub
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
