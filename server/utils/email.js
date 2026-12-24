import { Resend } from 'resend';
import nodemailer from 'nodemailer';
import dotenv from 'dotenv';

// Load server/.env regardless of the directory node was started from
dotenv.config({ path: new URL('../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
dotenv.config();

// ─── Resend Client ──────────────────────────────────────────────────────────────
// Uses the Resend API for transactional emails. Requires RESEND_API_KEY in .env.
// Free tier: 100 emails/day, 3000/month — more than enough for a marketplace MVP.
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

// ─── SMTP Transport (preferred when configured) ─────────────────────────────────
// When SMTP_HOST is set, mail is sent through the domain mailbox
// (e.g. update@marinestockhub.com) instead of Resend.
const smtpTransport = process.env.SMTP_HOST
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 465,
      secure: (Number(process.env.SMTP_PORT) || 465) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      // Fail fast instead of hanging for minutes when the host blocks or can't reach the mail server
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    })
  : null;

// Returns { data, error } like resend.emails.send so callers don't care which transport is used.
// SMTP is tried first; if it fails and RESEND_API_KEY is set, Resend is used as a fallback.
async function sendMail(mailOptions) {
  if (!smtpTransport) {
    if (!resend) return { data: null, error: { message: 'No email transport configured (set SMTP_* or RESEND_API_KEY)' } };
    return resend.emails.send(mailOptions);
  }
  try {
    const info = await smtpTransport.sendMail(mailOptions);
    return { data: { id: info.messageId }, error: null };
  } catch (err) {
    const detail = [err.code, err.responseCode, err.message].filter(Boolean).join(' ');
    console.error(`SMTP send to ${mailOptions.to} via ${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 465} failed: ${detail}`);
    if (resend) {
      console.log('Retrying through Resend...');
      const fallback = await resend.emails.send(mailOptions);
      if (!fallback.error) return fallback;
      console.error('Resend fallback failed:', fallback.error.message);
    }
    return { data: null, error: { message: detail } };
  }
}

const splitAddresses = (value) => (Array.isArray(value) ? value : String(value || '').split(/[,;]/))
  .map(a => String(a).trim()).filter(Boolean);

// Mail from a buyer to a seller. Everyone on a mail can read its To line, so Cc/Bcc recipients
// get their own copy instead of seeing the seller's address.
async function sendMailToSeller({ cc, bcc, ...mailOptions }) {
  const result = await sendMail(mailOptions);
  if (result.error) return result;
  for (const address of new Set([...splitAddresses(cc), ...splitAddresses(bcc)])) {
    const copy = await sendMail({ ...mailOptions, to: address });
    if (copy.error) console.error('Enquiry copy failed:', copy.error.message);
  }
  return result;
}

// System sender — must match the SMTP mailbox, or a verified domain in Resend (onboarding@resend.dev for testing)
const SYSTEM_FROM = process.env.SYSTEM_EMAIL_FROM || 'MarineStockHub Marketplace <onboarding@resend.dev>';

// Base URL for CTA links (e.g., accept inquiry buttons in emails)
const BASE_URL = process.env.BASE_URL || 'https://marinestockhub.com';


// ─── Professional HTML Email Template ────────────────────────────────────────────
// Generates a multi-million-dollar-grade B2B inquiry email with inline CSS.
// Compatible with Gmail, Outlook, Apple Mail, and all major email clients.
function buildInquiryEmailHTML({
  vendorName,
  buyerName,
  buyerEmail,
  productName,
  brand,
  partNumber,
  targetPrice,
  deliveryPort,
  deliveryRequirements,
  inquiryId,
}) {
  const acceptUrl = `${BASE_URL}/api/deal/accept?dealId=${inquiryId}`;
  const currentYear = new Date().getFullYear();

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>New Inquiry from MarineStockHub</title>
</head>
<body style="margin:0;padding:0;background-color:#0f172a;font-family:'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  
  <!-- Outer wrapper -->
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0f172a;padding:32px 16px;">
    <tr>
      <td align="center">

        <!-- Main card -->
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#1e293b;border-radius:16px;overflow:hidden;box-shadow:0 25px 50px rgba(0,0,0,0.4);">
          
          <!-- Header banner -->
          <tr>
            <td style="background:linear-gradient(135deg,#0ea5e9 0%,#6366f1 50%,#8b5cf6 100%);padding:40px 40px 32px 40px;text-align:center;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center">

                    <h1 style="margin:0;font-size:28px;font-weight:800;color:#ffffff;letter-spacing:-0.5px;">MARINESTOCKHUB</h1>
                    <p style="margin:6px 0 0 0;font-size:13px;color:rgba(255,255,255,0.8);text-transform:uppercase;letter-spacing:2px;">Maritime Spare Parts Marketplace</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Inquiry alert badge -->
          <tr>
            <td style="padding:28px 40px 0 40px;text-align:center;">
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
                <tr>
                  <td style="background:rgba(34,197,94,0.15);border:1px solid rgba(34,197,94,0.3);border-radius:100px;padding:8px 20px;">
                    <span style="color:#22c55e;font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:1px;">New Purchase Inquiry</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Greeting -->
          <tr>
            <td style="padding:24px 40px 0 40px;">
              <p style="margin:0;font-size:18px;color:#e2e8f0;line-height:1.6;">
                Dear <strong style="color:#ffffff;">${vendorName}</strong>,
              </p>
              <p style="margin:12px 0 0 0;font-size:15px;color:#94a3b8;line-height:1.7;">
                A verified buyer on MarineStockHub has expressed interest in one of your listed products. Please review the inquiry details below and respond at your earliest convenience.
              </p>
            </td>
          </tr>

          <!-- Product details card -->
          <tr>
            <td style="padding:24px 40px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:rgba(15,23,42,0.6);border:1px solid rgba(148,163,184,0.15);border-radius:12px;overflow:hidden;">
                
                <!-- Card header -->
                <tr>
                  <td colspan="2" style="background:rgba(14,165,233,0.1);border-bottom:1px solid rgba(148,163,184,0.1);padding:14px 20px;">
                    <span style="font-size:13px;font-weight:700;color:#38bdf8;text-transform:uppercase;letter-spacing:1.5px;">Product Details</span>
                  </td>
                </tr>

                <!-- Product Name -->
                <tr>
                  <td style="padding:14px 20px 6px 20px;font-size:13px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;width:140px;vertical-align:top;">Product</td>
                  <td style="padding:14px 20px 6px 20px;font-size:15px;color:#f1f5f9;font-weight:700;">${productName}</td>
                </tr>

                <!-- Brand -->
                <tr>
                  <td style="padding:6px 20px;font-size:13px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;vertical-align:top;">Brand</td>
                  <td style="padding:6px 20px;font-size:15px;color:#e2e8f0;">${brand || 'N/A'}</td>
                </tr>

                <!-- Part Number -->
                <tr>
                  <td style="padding:6px 20px;font-size:13px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;vertical-align:top;">Part Number</td>
                  <td style="padding:6px 20px;font-size:15px;color:#e2e8f0;font-family:'Courier New',monospace;">${partNumber || 'N/A'}</td>
                </tr>

                <!-- Target Price Removed -->
                <tr>
                  <td style="padding:6px 20px 14px 20px;font-size:13px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;vertical-align:top;">Delivery Port</td>
                  <td style="padding:6px 20px 14px 20px;font-size:15px;color:#e2e8f0;">${deliveryPort || 'To be discussed'}</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Delivery Requirements card -->
          <tr>
            <td style="padding:0 40px 24px 40px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:rgba(15,23,42,0.6);border:1px solid rgba(148,163,184,0.15);border-radius:12px;overflow:hidden;">
                <tr>
                  <td colspan="2" style="background:rgba(234,179,8,0.1);border-bottom:1px solid rgba(148,163,184,0.1);padding:14px 20px;">
                    <span style="font-size:13px;font-weight:700;color:#facc15;text-transform:uppercase;letter-spacing:1.5px;">Delivery Requirements</span>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 20px 6px 20px;font-size:13px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;width:140px;">Quantity</td>
                  <td style="padding:14px 20px 6px 20px;font-size:15px;color:#f1f5f9;font-weight:700;">${deliveryRequirements?.quantity || 'N/A'}</td>
                </tr>
                <tr>
                  <td style="padding:6px 20px 6px 20px;font-size:13px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">ETA</td>
                  <td style="padding:6px 20px 6px 20px;font-size:15px;color:#e2e8f0;">${deliveryRequirements?.eta || 'N/A'}</td>
                </tr>
                <tr>
                  <td style="padding:6px 20px 6px 20px;font-size:13px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">ETD</td>
                  <td style="padding:6px 20px 6px 20px;font-size:15px;color:#e2e8f0;">${deliveryRequirements?.etd || 'N/A'}</td>
                </tr>
                <tr>
                  <td style="padding:6px 20px 14px 20px;font-size:13px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Vessel Name</td>
                  <td style="padding:6px 20px 14px 20px;font-size:15px;color:#e2e8f0;">${deliveryRequirements?.vessel_name || 'N/A'}</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Buyer info card omitted to protect buyer confidentiality -->

          <!-- CTA Button -->
          <tr>
            <td style="padding:8px 40px 32px 40px;text-align:center;">
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
                <tr>
                  <td style="border-radius:12px;background:linear-gradient(135deg,#16a34a 0%,#15803d 100%);box-shadow:0 6px 20px rgba(22,163,74,0.5);">
                    <a href="${acceptUrl}" target="_blank" style="display:inline-block;padding:18px 48px;font-size:18px;font-weight:800;color:#ffffff;text-decoration:none;letter-spacing:0.5px;text-transform:uppercase;">
                      Accept & Secure Deal
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:16px 0 0 0;font-size:14px;color:#ef4444;font-weight:700;">
                This is a broadcast inquiry. The first seller to accept secures the contract.
              </p>
            </td>
          </tr>

          <!-- Divider -->
          <tr>
            <td style="padding:0 40px;">
              <div style="height:1px;background:linear-gradient(to right,transparent,rgba(148,163,184,0.2),transparent);"></div>
            </td>
          </tr>

          <!-- Surge warning notice -->
          <tr>
            <td style="padding:24px 40px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.2);border-radius:10px;padding:16px 20px;">
                <tr>
                  <td style="padding:16px 20px;">
                    <p style="margin:0;font-size:14px;color:#ef4444;font-weight:700;text-transform:uppercase;">
                      First-to-Accept Policy
                    </p>
                    <p style="margin:8px 0 0 0;font-size:13px;color:#fca5a5;line-height:1.6;">
                      This enquiry has been shared with multiple qualified sellers and is awarded on a first-to-accept basis. If you are able to fulfil the requirement, please accept promptly to secure the order.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:rgba(15,23,42,0.5);padding:24px 40px;text-align:center;border-top:1px solid rgba(148,163,184,0.08);">
              <p style="margin:0 0 4px 0;font-size:12px;color:#475569;">
                This email was sent by <strong style="color:#64748b;">MarineStockHub Maritime Marketplace</strong>
              </p>
              <p style="margin:0 0 4px 0;font-size:12px;color:#475569;">
                You can reply directly to this email to contact the buyer.
              </p>
              <p style="margin:12px 0 0 0;font-size:11px;color:#334155;">
                © ${currentYear} MarineStockHub. All rights reserved.
              </p>
            </td>
          </tr>

        </table>
        <!-- End main card -->

      </td>
    </tr>
  </table>

</body>
</html>
  `.trim();
}


// ─── Send Inquiry Email ──────────────────────────────────────────────────────────
// Called when a buyer submits an inquiry. Sends a professional HTML email to the
// vendor with full product details, and sets Reply-To to the buyer's email so
// direct replies go to the buyer.
export async function sendInquiryEmail({
  vendorName,
  vendorEmail,
  buyerName,
  buyerEmail,
  productName,
  brand,
  partNumber,
  targetPrice,
  deliveryPort,
  inquiryId,
  cc,
  bcc,
}) {
  const html = buildInquiryEmailHTML({
    vendorName,
    buyerName,
    buyerEmail,
    productName,
    brand,
    partNumber,
    targetPrice,
    deliveryPort,
    inquiryId,
  });

  const mailOptions = {
    from: SYSTEM_FROM,
    to: vendorEmail,
    subject: `New Inquiry: ${productName} — MarineStockHub Marketplace`,
    html,
  };

  if (cc) mailOptions.cc = cc;
  if (bcc) mailOptions.bcc = bcc;

  const { data, error } = await sendMail(mailOptions);

  if (error) {
    console.error('Resend email error:', error);
    throw new Error(`Email delivery failed: ${error.message}`);
  }

  console.log(`Inquiry email sent to ${vendorEmail} (Message ID: ${data?.id})`);
  return data;
}


export function getDefaultBulkMailParts({ vendorName, productCount, mailRef }) {
  const defaultIntro = `We would like to request your formal quotation, current stock availability, and earliest delivery lead time for the following ${productCount} marine spare part(s) / equipment:`;
  const defaultClosing = `Kindly provide your formal quotation specifying unit price, total price, delivery schedule, packing/forwarding charges (if applicable), and payment terms.${mailRef ? ` Please quote Reference No. #${mailRef} in all future correspondence.` : ''}`;
  const defaultSubject = `Request for Quotation${mailRef ? ` [Ref #${mailRef}]` : ''} — ${productCount} Item${productCount > 1 ? 's' : ''} | MarineStockHub`;
  const defaultGreeting = `Dear ${vendorName} Team,`;
  const defaultSignature = `MarineStockHub Procurement Desk\nMarineStockHub Maritime Marketplace`;
  return { defaultIntro, defaultClosing, defaultSubject, defaultGreeting, defaultSignature, greeting: defaultGreeting };
}

function ensureSubjectHasMailRef(rawSubject, fallbackSubject, mailRef) {
  const trimmed = String(rawSubject || '').trim();
  if (!trimmed) return fallbackSubject;
  if (!mailRef) return trimmed;
  if (trimmed.includes(`#${mailRef}`) || trimmed.includes(String(mailRef))) return trimmed;
  return `${trimmed} [Ref #${mailRef}]`;
}

// Builds the plain-text subject & body for one consolidated vendor email in a formal RFQ structure
export function buildBulkInquiryDraft({
  vendorName,
  products,
  deliveryPort,
  deliveryRequirements,
  mailRef,
  customSubject,
  customGreeting,
  customIntro,
  customClosing,
  customSignature,
  additionalNotes,
  customText,
}) {
  const productCount = products.length;
  const formattedDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const { defaultIntro, defaultClosing, defaultSubject, defaultGreeting, defaultSignature } = getDefaultBulkMailParts({
    vendorName,
    productCount,
    mailRef,
  });

  const subject = ensureSubjectHasMailRef(customSubject, defaultSubject, mailRef);

  if (customText && String(customText).trim()) {
    return {
      subject,
      text: String(customText).trim(),
      defaultIntro,
      defaultClosing,
      defaultGreeting,
      defaultSignature,
    };
  }

  const greetingText = (customGreeting !== undefined && customGreeting !== null && String(customGreeting).trim())
    ? String(customGreeting).trim()
    : defaultGreeting;
  const introText = (customIntro !== undefined && customIntro !== null && String(customIntro).trim())
    ? String(customIntro).trim()
    : defaultIntro;
  const closingText = (customClosing !== undefined && customClosing !== null && String(customClosing).trim())
    ? String(customClosing).trim()
    : defaultClosing;
  const signatureText = (customSignature !== undefined && customSignature !== null && String(customSignature).trim())
    ? String(customSignature).trim()
    : defaultSignature;
  const extraNotesText = additionalNotes && String(additionalNotes).trim() ? String(additionalNotes).trim() : '';

  const textItems = products.map((p, idx) => [
    `Item ${idx + 1}: ${p.product_name || p.category || 'Product'}`,
    `  - Equipment / Category : ${p.category || 'N/A'}`,
    `  - Manufacturer / Brand : ${p.brand || 'N/A'}`,
    `  - Model Number         : ${p.model_number || 'N/A'}`,
    `  - Part Number          : ${p.part_number || 'N/A'}`,
    `  - Condition            : ${p.equipment_condition || 'New'}`,
    `  - Listed Stock         : ${p.quantity ?? 'N/A'}`,
  ].join('\n')).join('\n\n');

  const divider = '------------------------------------------------------------------------';
  const text = [
    `Date: ${formattedDate}`,
    ...(mailRef ? [`Enquiry Reference No.: #${mailRef}`] : []),
    '',
    `To,`,
    `${vendorName}`,
    '',
    `Subject: ${subject}`,
    '',
    greetingText,
    '',
    `Greetings from MarineStockHub.`,
    '',
    introText,
    '',
    `ITEMIZED REQUIREMENT`,
    divider,
    textItems,
    divider,
    '',
    `DELIVERY & VESSEL DETAILS`,
    divider,
    `  - Vessel Name             : ${deliveryRequirements?.vessel_name || 'N/A'}`,
    `  - Destination Port        : ${deliveryPort || 'N/A'}`,
    `  - Expected Arrival (ETA)  : ${deliveryRequirements?.eta || 'N/A'}`,
    `  - Expected Departure (ETD): ${deliveryRequirements?.etd || 'N/A'}`,
    `  - Minimum Qty Required    : ${deliveryRequirements?.quantity || '1'}`,
    divider,
    ...(extraNotesText ? ['', `ADDITIONAL NOTES`, divider, extraNotesText, divider] : []),
    '',
    closingText,
    '',
    `Thank you and best regards,`,
    '',
    signatureText,
  ].join('\n');

  return { subject, text, defaultIntro, defaultClosing, defaultGreeting, defaultSignature };
}

// Builds the formal corporate HTML email body for one vendor (reused for both preview and send)
export function buildBulkInquiryEmailHTML({
  vendorName,
  products,
  deliveryPort,
  deliveryRequirements,
  mailRef,
  customSubject,
  customGreeting,
  customIntro,
  customClosing,
  customSignature,
  additionalNotes,
  customText,
}) {
  const currentYear = new Date().getFullYear();
  const productCount = products.length;
  const formattedDate = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const { defaultIntro, defaultClosing, defaultSubject, defaultGreeting, defaultSignature } = getDefaultBulkMailParts({
    vendorName,
    productCount,
    mailRef,
  });
  const subject = ensureSubjectHasMailRef(customSubject, defaultSubject, mailRef);
  const greetingText = (customGreeting !== undefined && customGreeting !== null && String(customGreeting).trim())
    ? String(customGreeting).trim()
    : defaultGreeting;
  const introText = (customIntro !== undefined && customIntro !== null && String(customIntro).trim())
    ? String(customIntro).trim()
    : defaultIntro;
  const closingText = (customClosing !== undefined && customClosing !== null && String(customClosing).trim())
    ? String(customClosing).trim()
    : defaultClosing;
  const signatureText = (customSignature !== undefined && customSignature !== null && String(customSignature).trim())
    ? String(customSignature).trim()
    : defaultSignature;
  const extraNotesText = additionalNotes && String(additionalNotes).trim() ? String(additionalNotes).trim() : '';

  if (customText && String(customText).trim()) {
    const bodyHtml = escapeHtml(String(customText).trim()).replace(/\r?\n/g, '<br>');
    return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="680" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="background-color:#0f2942;padding:24px 32px;border-bottom:4px solid #0284c7;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <h1 style="margin:0;font-size:21px;font-weight:800;color:#ffffff;letter-spacing:0.6px;">MARINESTOCKHUB</h1>
                    <p style="margin:4px 0 0 0;font-size:11px;color:#bae6fd;text-transform:uppercase;letter-spacing:1.4px;">Request for Quotation · Maritime Spare Parts Marketplace</p>
                  </td>
                  <td style="text-align:right;vertical-align:middle;">
                    ${mailRef ? `<div style="display:inline-block;background:#ffffff;color:#0f2942;padding:6px 12px;border-radius:4px;font-size:12px;font-weight:700;font-family:'Courier New',monospace;">Ref #${escapeHtml(mailRef)}</div>` : ''}
                    <div style="margin-top:6px;font-size:12px;color:#e2e8f0;">Date: ${escapeHtml(formattedDate)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;font-size:14px;color:#0f172a;line-height:1.7;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;padding:14px 32px;text-align:center;border-top:1px solid #e2e8f0;">
              <p style="margin:0;font-size:11px;color:#64748b;">
                This formal Request for Quotation was generated by MarineStockHub Maritime Marketplace. · © ${currentYear} MarineStockHub.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `.trim();
  }

  const productRowsHtml = products.map((p, idx) => `
    <tr>
      <td style="padding:10px 12px;border:1px solid #cbd5e1;font-size:13px;color:#334155;text-align:center;vertical-align:top;">${idx + 1}</td>
      <td style="padding:10px 12px;border:1px solid #cbd5e1;font-size:13px;color:#0f172a;font-weight:700;vertical-align:top;">
        ${escapeHtml(p.product_name || p.category || 'Product')}
      </td>
      <td style="padding:10px 12px;border:1px solid #cbd5e1;font-size:13px;color:#334155;vertical-align:top;">
        ${escapeHtml(p.category || 'N/A')}
      </td>
      <td style="padding:10px 12px;border:1px solid #cbd5e1;font-size:13px;color:#334155;vertical-align:top;">
        ${escapeHtml(p.brand || 'N/A')}${p.model_number ? ` / ${escapeHtml(p.model_number)}` : ''}
      </td>
      <td style="padding:10px 12px;border:1px solid #cbd5e1;font-size:13px;color:#0f172a;font-family:'Courier New',monospace;vertical-align:top;">
        ${escapeHtml(p.part_number || 'N/A')}
      </td>
      <td style="padding:10px 12px;border:1px solid #cbd5e1;font-size:13px;color:#334155;vertical-align:top;">
        ${escapeHtml(p.equipment_condition || 'New')}
      </td>
      <td style="padding:10px 12px;border:1px solid #cbd5e1;font-size:13px;color:#0f2942;font-weight:700;text-align:center;vertical-align:top;">
        ${escapeHtml(p.quantity !== undefined && p.quantity !== null && String(p.quantity).trim() !== '' ? String(p.quantity).trim() : '0')}
      </td>
    </tr>
  `).join('');

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="680" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;">
          <!-- Corporate Letterhead Header -->
          <tr>
            <td style="background-color:#0f2942;padding:24px 32px;border-bottom:4px solid #0284c7;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <h1 style="margin:0;font-size:21px;font-weight:800;color:#ffffff;letter-spacing:0.6px;">MARINESTOCKHUB</h1>
                    <p style="margin:4px 0 0 0;font-size:11px;color:#bae6fd;text-transform:uppercase;letter-spacing:1.4px;">Request for Quotation · Maritime Spare Parts Marketplace</p>
                  </td>
                  <td style="text-align:right;vertical-align:middle;">
                    ${mailRef ? `<div style="display:inline-block;background:#ffffff;color:#0f2942;padding:6px 12px;border-radius:4px;font-size:12px;font-weight:700;font-family:'Courier New',monospace;">Ref #${escapeHtml(mailRef)}</div>` : ''}
                    <div style="margin-top:6px;font-size:12px;color:#e2e8f0;">Date: ${escapeHtml(formattedDate)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Recipient & Subject Block -->
          <tr>
            <td style="padding:26px 32px 12px 32px;">
              <p style="margin:0 0 4px 0;font-size:13px;color:#64748b;font-weight:600;">To,</p>
              <p style="margin:0 0 14px 0;font-size:15px;color:#0f172a;font-weight:700;">${escapeHtml(vendorName)}</p>
              <p style="margin:0 0 18px 0;padding:10px 14px;background-color:#f8fafc;border-left:3px solid #0284c7;font-size:13px;color:#0f172a;">
                <strong>Subject:</strong> ${escapeHtml(subject)}
              </p>

              <p style="margin:0 0 12px 0;font-size:14px;color:#0f172a;line-height:1.6;font-weight:600;">
                ${escapeHtml(greetingText)}
              </p>
              <p style="margin:0 0 12px 0;font-size:14px;color:#334155;line-height:1.65;">
                Greetings from MarineStockHub.
              </p>
              <p style="margin:0;font-size:14px;color:#334155;line-height:1.65;">
                ${escapeHtml(introText).replace(/\r?\n/g, '<br>')}
              </p>
            </td>
          </tr>

          <!-- Itemized Requirement Table -->
          <tr>
            <td style="padding:14px 32px;">
              <p style="margin:0 0 8px 0;font-size:12px;font-weight:700;color:#0f2942;text-transform:uppercase;letter-spacing:0.8px;">1. Itemized Requirement</p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                <thead>
                  <tr style="background-color:#f1f5f9;">
                    <th style="padding:9px 10px;border:1px solid #cbd5e1;text-align:center;font-size:11px;color:#0f2942;text-transform:uppercase;letter-spacing:0.5px;">#</th>
                    <th style="padding:9px 10px;border:1px solid #cbd5e1;text-align:left;font-size:11px;color:#0f2942;text-transform:uppercase;letter-spacing:0.5px;">Part / Product</th>
                    <th style="padding:9px 10px;border:1px solid #cbd5e1;text-align:left;font-size:11px;color:#0f2942;text-transform:uppercase;letter-spacing:0.5px;">Equipment</th>
                    <th style="padding:9px 10px;border:1px solid #cbd5e1;text-align:left;font-size:11px;color:#0f2942;text-transform:uppercase;letter-spacing:0.5px;">Brand / Model</th>
                    <th style="padding:9px 10px;border:1px solid #cbd5e1;text-align:left;font-size:11px;color:#0f2942;text-transform:uppercase;letter-spacing:0.5px;">Part No.</th>
                    <th style="padding:9px 10px;border:1px solid #cbd5e1;text-align:left;font-size:11px;color:#0f2942;text-transform:uppercase;letter-spacing:0.5px;">Condition</th>
                    <th style="padding:9px 10px;border:1px solid #cbd5e1;text-align:center;font-size:11px;color:#0f2942;text-transform:uppercase;letter-spacing:0.5px;">Stock</th>
                  </tr>
                </thead>
                <tbody>
                  ${productRowsHtml}
                </tbody>
              </table>
            </td>
          </tr>

          <!-- Delivery & Vessel Details -->
          <tr>
            <td style="padding:8px 32px 16px 32px;">
              <p style="margin:0 0 8px 0;font-size:12px;font-weight:700;color:#0f2942;text-transform:uppercase;letter-spacing:0.8px;">2. Delivery &amp; Vessel Details</p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                <tr>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;background:#f8fafc;font-size:12px;font-weight:600;color:#475569;width:210px;">Vessel Name</td>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;font-size:13px;color:#0f172a;">${escapeHtml(deliveryRequirements?.vessel_name || 'N/A')}</td>
                </tr>
                <tr>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;background:#f8fafc;font-size:12px;font-weight:600;color:#475569;">Destination Port</td>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;font-size:13px;color:#0f172a;font-weight:600;">${escapeHtml(deliveryPort || 'N/A')}</td>
                </tr>
                <tr>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;background:#f8fafc;font-size:12px;font-weight:600;color:#475569;">Expected Arrival (ETA)</td>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;font-size:13px;color:#0f172a;">${escapeHtml(deliveryRequirements?.eta || 'N/A')}</td>
                </tr>
                <tr>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;background:#f8fafc;font-size:12px;font-weight:600;color:#475569;">Expected Departure (ETD)</td>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;font-size:13px;color:#0f172a;">${escapeHtml(deliveryRequirements?.etd || 'N/A')}</td>
                </tr>
                <tr>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;background:#f8fafc;font-size:12px;font-weight:600;color:#475569;">Minimum Qty Required</td>
                  <td style="padding:8px 12px;border:1px solid #cbd5e1;font-size:13px;color:#0f172a;">${escapeHtml(String(deliveryRequirements?.quantity || '1'))}</td>
                </tr>
              </table>
            </td>
          </tr>

          ${extraNotesText ? `
          <!-- Additional Notes -->
          <tr>
            <td style="padding:0 32px 16px 32px;">
              <p style="margin:0 0 8px 0;font-size:12px;font-weight:700;color:#0f2942;text-transform:uppercase;letter-spacing:0.8px;">3. Additional Remarks</p>
              <div style="padding:10px 14px;border:1px solid #cbd5e1;background:#f8fafc;border-radius:4px;font-size:13px;color:#0f172a;line-height:1.6;">
                ${escapeHtml(extraNotesText).replace(/\r?\n/g, '<br>')}
              </div>
            </td>
          </tr>
          ` : ''}

          <!-- Closing & Signature -->
          <tr>
            <td style="padding:8px 32px 28px 32px;">
              <p style="margin:0 0 14px 0;font-size:14px;color:#334155;line-height:1.65;">
                ${escapeHtml(closingText).replace(/\r?\n/g, '<br>')}
              </p>
              <p style="margin:0 0 16px 0;font-size:14px;color:#334155;line-height:1.65;">
                Thank you and best regards,
              </p>
              <p style="margin:0;font-size:14px;color:#0f172a;font-weight:600;line-height:1.6;">${escapeHtml(signatureText).replace(/\r?\n/g, '<br>')}</p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#f8fafc;padding:14px 32px;text-align:center;border-top:1px solid #e2e8f0;">
              <p style="margin:0;font-size:11px;color:#64748b;">
                This formal Request for Quotation was generated by MarineStockHub Maritime Marketplace. · © ${currentYear} MarineStockHub.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();
}

// ─── Consolidated Bulk Inquiry Email (one email per vendor) ─────────────────────
// Combines all selected products belonging to the same vendor into a single HTML + text email.
export async function sendBulkInquiryEmail({
  vendorName,
  vendorEmail,
  products,
  deliveryPort,
  deliveryRequirements,
  mailRef,
  customSubject,
  customGreeting,
  customIntro,
  customClosing,
  customSignature,
  additionalNotes,
  customText,
  cc,
  bcc,
}) {
  const productCount = products.length;
  const { subject, text } = buildBulkInquiryDraft({
    vendorName,
    products,
    deliveryPort,
    deliveryRequirements,
    mailRef,
    customSubject,
    customGreeting,
    customIntro,
    customClosing,
    customSignature,
    additionalNotes,
    customText,
  });

  const html = buildBulkInquiryEmailHTML({
    vendorName,
    products,
    deliveryPort,
    deliveryRequirements,
    mailRef,
    customSubject,
    customGreeting,
    customIntro,
    customClosing,
    customSignature,
    additionalNotes,
    customText,
  });

  const mailOptions = {
    from: SYSTEM_FROM,
    to: vendorEmail,
    subject,
    html,
    text,
  };

  if (cc) mailOptions.cc = cc;
  if (bcc) mailOptions.bcc = bcc;

  const { data, error } = await sendMailToSeller(mailOptions);
  if (error) {
    console.error(`Bulk inquiry email error for ${vendorEmail}:`, error);
    throw new Error(`Email delivery failed: ${error.message}`);
  }

  console.log(`Bulk inquiry email sent to ${vendorEmail} for ${productCount} product(s) (Ref #${mailRef || 'N/A'}, Message ID: ${data?.id})`);
  return { messageId: data?.id, subject, text, mailRef };
}


// ─── Enquiry or follow-up as written by the buyer ───────────────────────────────
// Sent by us so the buyer never needs the seller's address; replies go to the buyer.
export async function sendBuyerMessageToSeller({ to, buyerEmail, cc, bcc, subject, text }) {
  const { data, error } = await sendMailToSeller({
    from: SYSTEM_FROM,
    to,
    ...(buyerEmail && { replyTo: buyerEmail }),
    cc,
    bcc,
    subject,
    text,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#202124;">${escapeHtml(text).replace(/\r?\n/g, '<br>')}</div>`,
  });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
  return data;
}


// ─── Legacy Notification (kept for backward compatibility) ───────────────────────
// Lightweight notification used by other parts of the system (e.g., status changes).
export async function sendProviderNotification(providerEmail, buyerName, productName, cc, bcc) {
  try {
    const mailOptions = {
      from: SYSTEM_FROM,
      to: providerEmail,
      subject: `New Inquiry Received: ${productName}`,
      html: `
        <div style="font-family:Arial,sans-serif;padding:20px;color:#e2e8f0;background:#1e293b;border-radius:12px;">
          <h2 style="color:#38bdf8;">New Inquiry Received!</h2>
          <p>Hello,</p>
          <p>You have received a new inquiry on MarineStockHub regarding your product:</p>
          <div style="background:#0f172a;padding:15px;border-left:4px solid #38bdf8;margin:15px 0;border-radius:6px;">
            <strong style="color:#f1f5f9;">${productName}</strong>
          </div>
          <p>Please log in to your Provider Dashboard to view the details and respond to the buyer.</p>
          <br/>
          <p>Best regards,<br/><strong>MarineStockHub Team</strong></p>
        </div>
      `,
    };

    if (cc) mailOptions.cc = cc;
    if (bcc) mailOptions.bcc = bcc;

    const { data, error } = await sendMail(mailOptions);

    if (error) {
      console.error('Notification email error:', error);
      return;
    }
    console.log('Notification email sent to provider:', providerEmail, '| ID:', data?.id);
  } catch (error) {
    console.error('Error sending email notification:', error);
  }
}


// ─── Password Reset Email ────────────────────────────────────────────────────────
// Sends a one-time reset link. FRONTEND_URL lets dev point at the Vite server
// (e.g. http://localhost:5173); in production the API serves the client, so
// BASE_URL is used as the fallback.
const FRONTEND_URL = process.env.FRONTEND_URL || BASE_URL;

export async function sendPasswordResetEmail({ to, username, token, expiresInMinutes }) {
  const resetUrl = `${FRONTEND_URL}/reset-password?token=${encodeURIComponent(token)}`;
  const currentYear = new Date().getFullYear();

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset your MarineStockHub password</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background:linear-gradient(135deg,#0ea5e9 0%,#2563eb 100%);padding:32px 40px;text-align:center;">

              <h1 style="margin:0;font-size:24px;font-weight:800;color:#ffffff;letter-spacing:-0.5px;">MARINESTOCKHUB</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:36px 40px 8px 40px;color:#1e293b;">
              <h2 style="margin:0 0 16px 0;font-size:20px;">Reset your password</h2>
              <p style="margin:0 0 12px 0;font-size:15px;line-height:1.6;">Hello <strong>${username}</strong>,</p>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;">We received a request to reset the password for your MarineStockHub account. Click the button below to choose a new password. This link expires in <strong>${expiresInMinutes} minutes</strong> and can only be used once.</p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 24px auto;">
                <tr>
                  <td style="background:#2563eb;border-radius:10px;">
                    <a href="${resetUrl}" style="display:inline-block;padding:14px 32px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">Reset Password</a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px 0;font-size:13px;color:#64748b;line-height:1.6;">If the button doesn't work, copy and paste this link into your browser:</p>
              <p style="margin:0 0 24px 0;font-size:13px;word-break:break-all;"><a href="${resetUrl}" style="color:#2563eb;">${resetUrl}</a></p>
              <p style="margin:0 0 24px 0;font-size:13px;color:#64748b;line-height:1.6;">If you didn't request a password reset, you can safely ignore this email — your password will not change.</p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 40px;border-top:1px solid #e2e8f0;text-align:center;font-size:12px;color:#94a3b8;">
              © ${currentYear} MarineStockHub · This is an automated message, please do not reply.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const { data, error } = await sendMail({
    from: SYSTEM_FROM,
    to,
    subject: 'Reset your MarineStockHub password',
    html,
    text: `Hello ${username},\n\nReset your MarineStockHub password using this link (expires in ${expiresInMinutes} minutes):\n${resetUrl}\n\nIf you didn't request this, ignore this email.`,
  });

  if (error) {
    console.error('Password reset email error:', error);
    throw new Error(`Email delivery failed: ${error.message}`);
  }

  console.log(`Password reset email sent to ${to} (Message ID: ${data?.id})`);
  return data;
}


// ─── Account Status Emails ───────────────────────────────────────────────────────
// Sent to buyers / sellers when they register (pending) and when management
// approves or rejects their account.
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const ACCOUNT_STATUS_COPY = {
  pending: {
    subject: 'We received your MarineStockHub registration',
    heading: 'Registration received',
    body: 'Thank you for registering. Our management team reviews every new account to keep the marketplace trusted and verified. You will receive another email as soon as your account has been reviewed — usually within 1 business day.',
    cta: null,
  },
  approved: {
    subject: 'Your MarineStockHub account has been approved',
    heading: 'Your account is approved',
    body: 'Good news — your account has been verified and approved by our management team. You can now sign in and start using MarineStockHub.',
    cta: 'Sign In',
  },
  rejected: {
    subject: 'Update on your MarineStockHub registration',
    heading: 'Registration not approved',
    body: 'After review, we were unable to approve your account at this time. If you believe this is a mistake or would like to provide more information, simply reply to this email or contact our support team.',
    cta: null,
  },
};

function buildSimpleEmailHTML({ heading, paragraphs, ctaLabel, ctaUrl, bodyHtml = '' }) {
  const currentYear = new Date().getFullYear();
  return `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f1f5f9;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
        <tr><td style="background:linear-gradient(135deg,#0ea5e9 0%,#2563eb 100%);padding:32px 40px;text-align:center;">

          <h1 style="margin:0;font-size:24px;font-weight:800;color:#ffffff;letter-spacing:-0.5px;">MARINESTOCKHUB</h1>
        </td></tr>
        <tr><td style="padding:36px 40px 24px 40px;color:#1e293b;">
          <h2 style="margin:0 0 16px 0;font-size:20px;">${heading}</h2>
          ${paragraphs.map(p => `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;">${p}</p>`).join('')}
          ${bodyHtml}
          ${ctaLabel ? `
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:12px auto 8px auto;">
            <tr><td style="background:#2563eb;border-radius:10px;">
              <a href="${ctaUrl}" style="display:inline-block;padding:14px 32px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">${ctaLabel}</a>
            </td></tr>
          </table>` : ''}
        </td></tr>
        <tr><td style="padding:20px 40px;border-top:1px solid #e2e8f0;text-align:center;font-size:12px;color:#94a3b8;">
          © ${currentYear} MarineStockHub · Maritime Spare Parts Marketplace
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export async function sendAccountStatusEmail({ to, username, role, status }) {
  const base = ACCOUNT_STATUS_COPY[status];
  if (!to || !base) return;
  // Approved resellers are told how to unlock enquiries
  const copy = role === 'reseller' && status === 'approved'
    ? { ...base, body: `${base.body} To start sending enquiries to sellers, recharge your wallet with a minimum of ₹500 from your dashboard — a fixed amount is deducted each time you send an enquiry.` }
    : base;

  const roleLabel = role === 'buyer' || role === 'reseller' ? role : 'seller';
  const html = buildSimpleEmailHTML({
    heading: copy.heading,
    paragraphs: [
      `Hello <strong>${escapeHtml(username)}</strong>,`,
      copy.body,
      `Account type: <strong>${roleLabel}</strong> · Username: <strong>${escapeHtml(username)}</strong>`,
    ],
    ctaLabel: copy.cta,
    ctaUrl: `${FRONTEND_URL}/login`,
  });

  const { data, error } = await sendMail({ from: SYSTEM_FROM, to, subject: copy.subject, html });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
  console.log(`Account ${status} email sent to ${to} (Message ID: ${data?.id})`);
  return data;
}

// Optional alert to the management inbox (MANAGEMENT_NOTIFY_EMAIL) for every new registration
export async function sendNewRegistrationAlert({ to, username, role, email }) {
  const roleLabel = role === 'buyer' ? 'Buyer' : 'Seller';
  const html = buildSimpleEmailHTML({
    heading: `New ${roleLabel.toLowerCase()} awaiting approval`,
    paragraphs: [
      `A new <strong>${roleLabel}</strong> account has registered and is waiting for review.`,
      `Username: <strong>${escapeHtml(username)}</strong><br/>Email: <strong>${escapeHtml(email || 'N/A')}</strong>`,
    ],
    ctaLabel: 'Open Approval Queue',
    ctaUrl: `${FRONTEND_URL}/management/dashboard`,
  });

  const { error } = await sendMail({ from: SYSTEM_FROM, to, subject: `New ${roleLabel} registration: ${username}`, html });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
}


// ─── Registration OTP Email ──────────────────────────────────────────────────────
export async function sendRegistrationOtpEmail({ to, username, code, expiresInMinutes }) {
  const digits = code.split('').map(d =>
    `<td style="width:44px;height:52px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;text-align:center;font-size:26px;font-weight:800;color:#0f172a;font-family:Consolas,'Courier New',monospace;">${d}</td><td style="width:6px;"></td>`
  ).join('');

  const html = buildSimpleEmailHTML({
    heading: 'Verify your email address',
    paragraphs: [
      `Hello${username ? ` <strong>${escapeHtml(username)}</strong>` : ''},`,
      'Use the verification code below to complete your MarineStockHub registration:',
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px auto 4px auto;"><tr>${digits}</tr></table>`,
      `This code expires in <strong>${expiresInMinutes} minutes</strong>. Never share it with anyone — MarineStockHub staff will never ask for it.`,
      '<span style="color:#64748b;font-size:13px;">If you didn\'t try to register, you can safely ignore this email.</span>',
    ],
  });

  const { data, error } = await sendMail({
    from: SYSTEM_FROM,
    to,
    subject: `${code} is your MarineStockHub verification code`,
    html,
    text: `Your MarineStockHub verification code is ${code}. It expires in ${expiresInMinutes} minutes.`,
  });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
  console.log(`Registration OTP sent to ${to} (Message ID: ${data?.id})`);
  return data;
}


// ─── Daily Low-Stock Email (sent by cron at 5 PM) ───────────────────────────────
// Email version of the red low-stock pop-up on the seller dashboard.
export async function sendLowStockEmail({ to, username, companyName, products, threshold }) {
  if (!to || !products?.length) return;
  const cell = 'padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:13px;text-align:left;';
  const head = `${cell}background:#fef2f2;color:#991b1b;font-weight:700;`;
  const rows = products.map(p => `
    <tr>
      <td style="${cell}font-weight:600;">${escapeHtml(p.name)}</td>
      <td style="${cell}">${escapeHtml([p.category, p.brand, p.model_number].filter(Boolean).join(' · ') || '—')}</td>
      <td style="${cell}">${escapeHtml(p.part_number || '—')}</td>
      <td style="${cell}text-align:center;font-weight:800;color:#dc2626;">${Number(p.quantity) || 0}</td>
    </tr>`).join('');

  const html = buildSimpleEmailHTML({
    heading: 'Low stock warning — please refill or update your stock',
    paragraphs: [
      `Hello <strong>${escapeHtml(companyName || username)}</strong>,`,
      `<strong>${products.length}</strong> of your product${products.length === 1 ? ' is' : 's are'} running low (fewer than ${threshold} units left). Refill them, or update the quantity if your stock has changed, so buyers see accurate availability.`,
    ],
    bodyHtml: `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #fecaca;border-radius:10px;border-collapse:separate;overflow:hidden;margin:4px 0 18px 0;">
        <tr><th style="${head}">Product</th><th style="${head}">Equipment · Maker · Model</th><th style="${head}">Part No.</th><th style="${head}text-align:center;">Qty left</th></tr>
        ${rows}
      </table>`,
    ctaLabel: 'Update My Stock',
    ctaUrl: `${FRONTEND_URL}/seller/dashboard`,
  });

  const subject = `Low stock alert: ${products.length} product${products.length === 1 ? '' : 's'} running low on MarineStockHub`;
  const { data, error } = await sendMail({ from: SYSTEM_FROM, to, subject, html });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
  console.log(`Low stock email sent to ${to} (${products.length} products, Message ID: ${data?.id})`);
  return data;
}

// ─── Seller inactivity: warning → freeze → unfreeze ─────────────────────────────
const fmtDeadline = (d) => new Date(d).toLocaleString('en-IN', {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
  timeZone: process.env.LOW_STOCK_EMAIL_TZ || 'Asia/Kolkata',
}) + ' IST';

export async function sendInactivityWarningEmail({ to, username, companyName, inactiveDays, deadline }) {
  if (!to) return;
  const html = buildSimpleEmailHTML({
    heading: 'Action required: your seller account has been inactive',
    paragraphs: [
      `Hello <strong>${escapeHtml(companyName || username)}</strong>,`,
      `You have not signed in to MarineStockHub for <strong>${inactiveDays} days</strong>. Buyers rely on current stock information, so please sign in and update your inventory.`,
      `If you do not sign in before <strong>${fmtDeadline(deadline)}</strong>, your account will be <strong>frozen</strong> and buyers will no longer be able to see your inventory. A frozen account can only be reactivated by MarineStockHub management on request.`,
    ],
    ctaLabel: 'Sign In and Update Inventory',
    ctaUrl: `${FRONTEND_URL}/login`,
  });
  const { error } = await sendMail({ from: SYSTEM_FROM, to, subject: 'Action required: sign in within 2 days to keep your MarineStockHub listings visible', html });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
}

export async function sendAccountFrozenEmail({ to, username, companyName }) {
  if (!to) return;
  const html = buildSimpleEmailHTML({
    heading: 'Your seller account has been frozen',
    paragraphs: [
      `Hello <strong>${escapeHtml(companyName || username)}</strong>,`,
      'Because your account was inactive and you did not sign in after our warning, your MarineStockHub seller account has been frozen. Your inventory is currently hidden from all buyers.',
      'To reactivate your account, sign in and submit a reactivation request. MarineStockHub management will review it and notify you by email.',
    ],
    ctaLabel: 'Request Reactivation',
    ctaUrl: `${FRONTEND_URL}/login`,
  });
  const { error } = await sendMail({ from: SYSTEM_FROM, to, subject: 'Your MarineStockHub seller account has been frozen', html });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
}

export async function sendAccountUnfrozenEmail({ to, username, companyName }) {
  if (!to) return;
  const html = buildSimpleEmailHTML({
    heading: 'Your seller account has been reactivated',
    paragraphs: [
      `Hello <strong>${escapeHtml(companyName || username)}</strong>,`,
      'MarineStockHub management has approved your request. Your account is active again and your inventory is visible to buyers.',
      'Please review and update your stock now, and sign in at least once a week to keep your account active.',
    ],
    ctaLabel: 'Sign In',
    ctaUrl: `${FRONTEND_URL}/login`,
  });
  const { error } = await sendMail({ from: SYSTEM_FROM, to, subject: 'Your MarineStockHub seller account has been reactivated', html });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
}

export async function sendUnfreezeRequestAlert({ to, username, companyName, note }) {
  if (!to) return;
  const html = buildSimpleEmailHTML({
    heading: 'Seller reactivation request',
    paragraphs: [
      `<strong>${escapeHtml(companyName || username)}</strong> (@${escapeHtml(username)}) has asked for their frozen seller account to be reactivated.`,
      note ? `Message from the seller: <em>${escapeHtml(note)}</em>` : 'No message was included.',
    ],
    ctaLabel: 'Review in Management Console',
    ctaUrl: `${FRONTEND_URL}/management/dashboard`,
  });
  const { error } = await sendMail({ from: SYSTEM_FROM, to, subject: `Reactivation request: ${companyName || username}`, html });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
}

// ─── Stock requests ─────────────────────────────────────────────────────────────
const stockName = ({ item, manufacturer, model }) => [item, manufacturer, model].filter(Boolean).join(' · ');

// A buyer / reseller asked for stock that isn't in the marketplace
export async function sendStockRequestAlert({ to, username, role, email, phone, item, manufacturer, model, quantity, note, searchQuery }) {
  if (!to) return;
  const details = [
    ['Needed', item], ['Manufacturer', manufacturer], ['Model', model], ['Quantity', quantity],
    ['Note', note], ['Searched for', searchQuery], ['Email', email], ['Phone', phone],
  ].filter(([, v]) => v).map(([label, v]) => `<strong>${label}:</strong> ${escapeHtml(v)}`).join('<br>');
  const html = buildSimpleEmailHTML({
    heading: 'New stock request',
    paragraphs: [`<strong>@${escapeHtml(username)}</strong> (${escapeHtml(role)}) couldn't find this stock on MarineStockHub and has requested it.`, details],
    ctaLabel: 'Open Management Console',
    ctaUrl: `${FRONTEND_URL}/management/dashboard`,
  });
  const subject = `Stock request: ${stockName({ item, manufacturer, model })}`.replace(/\s+/g, ' ').slice(0, 200);
  const { error } = await sendMail({ from: SYSTEM_FROM, to, subject, html });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
}

// Tells the person who asked that management found the stock
export async function sendStockFoundEmail({ to, username, item, manufacturer, model }) {
  const html = buildSimpleEmailHTML({
    heading: 'We found the stock you requested',
    paragraphs: [
      `Hello ${escapeHtml(username)},`,
      `Good news: <strong>${escapeHtml(stockName({ item, manufacturer, model }))}</strong>, which you requested on MarineStockHub, is now available.`,
      'Open the marketplace to view it and send your enquiry.',
    ],
    ctaLabel: 'View Stock',
    ctaUrl: `${FRONTEND_URL}/marketplace?q=${encodeURIComponent(item)}`,
  });
  const { error } = await sendMail({ from: SYSTEM_FROM, to, subject: 'The stock you requested is now available', html });
  if (error) throw new Error(`Email delivery failed: ${error.message}`);
}
