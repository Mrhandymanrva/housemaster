/**
 * HTML renderings of the report model.
 *
 *   renderReportHtml   the full report — the homeowner's link, and the copy the
 *                      office opens on the desktop
 *   renderEmailHtml    the short cover note; the report itself rides along as
 *                      the PDF, so the body does not repeat it for mail clients
 *                      to mangle
 *   renderReferralHtml what Mr. Handyman receives
 *
 * Inline styles throughout: this has to survive a browser and Outlook alike.
 */
import { ZONE_LABELS } from '../../field/app/hhcBuckets.js';

export const escapeHtml = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const e = escapeHtml;

export const INK = '#1F2933';
export const MUTED = '#616E7C';
export const RULE = '#E4E7EB';
export const BRAND = '#1B6E3A';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function photoStrip(finding, model) {
  const photos = (finding.photos || []).filter((p) => p.id);
  if (!photos.length) return '';
  const tiles = photos.map((p) => `
    <a href="${e(model.links.photoPath(p.id))}" target="_blank" rel="noopener" style="flex:0 0 auto;">
      <img src="${e(model.links.photoPath(p.id))}" alt="${e(finding.label)}"
           style="width:190px;height:140px;object-fit:cover;border-radius:8px;border:1px solid ${RULE};display:block;" />
    </a>`).join('');
  return `<div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:12px;">${tiles}</div>`;
}

function findingBlock(f, section, model) {
  return `
    <article style="border:1px solid ${RULE};border-left:4px solid ${section.color};border-radius:8px;padding:16px;margin-bottom:12px;background:#FFFFFF;">
      <h4 style="margin:0;font-size:16px;color:${INK};">${e(f.label)}</h4>
      <p style="margin:4px 0 0;font-size:12px;color:${MUTED};text-transform:uppercase;letter-spacing:.04em;">
        ${e(ZONE_LABELS[f.zone] || '')} · ${e(f.section)}
      </p>
      ${f.note ? `<p style="margin:10px 0 0;font-size:14px;line-height:1.55;color:${INK};">${e(f.note)}</p>` : ''}
      ${photoStrip(f, model)}
    </article>`;
}

function sectionBlock(section, model) {
  return `
    <section style="margin:0 0 28px;">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;">
        <span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${section.color};"></span>
        <h3 style="margin:0;font-size:18px;color:${INK};">${e(section.label)}</h3>
        <span style="font-size:13px;color:${MUTED};">(${section.findings.length})</span>
      </div>
      <p style="margin:0 0 14px 24px;font-size:13px;color:${MUTED};">${e(section.guidance)}</p>
      ${section.findings.map((f) => findingBlock(f, section, model)).join('')}
    </section>`;
}

function summaryStrip(model) {
  const chips = model.sections.map((s) => `
    <div style="flex:1 1 0;min-width:110px;border:1px solid ${RULE};border-radius:8px;padding:12px;text-align:center;background:#FFFFFF;">
      <div style="font-size:26px;font-weight:700;color:${s.color};line-height:1;">${s.findings.length}</div>
      <div style="font-size:12px;color:${MUTED};margin-top:6px;">${e(s.label)}</div>
    </div>`).join('');
  return `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:0 0 28px;">${chips}</div>`;
}

/**
 * The homeowner's "have Mr. Handyman quote this" form. A plain HTML form that
 * posts back to the report link — no script, so it works in whatever browser
 * an email client opens.
 */
function quoteBlock(model, quote) {
  if (!quote?.enabled || !model.handyman.enabled) return '';
  const opps = model.sections.filter((s) => s.opportunity).flatMap((s) => s.findings);
  if (!opps.length) return '';
  const name = e(model.handyman.name);

  if (quote.flash) {
    return `
      <section id="quote" style="background:#F0F7F2;border:1px solid #B7D9C2;border-radius:12px;padding:20px 24px;margin-bottom:24px;">
        <h3 style="margin:0 0 6px;font-size:18px;">${e(quote.flash.title)}</h3>
        <p style="margin:0;font-size:14px;line-height:1.6;">${e(quote.flash.body)}</p>
      </section>`;
  }

  const boxes = opps.map((f) => `
    <label style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid ${RULE};font-size:14px;">
      <input type="checkbox" name="finding" value="${e(f.id)}" checked style="margin-top:3px;width:18px;height:18px;" />
      <span>${e(f.label)}</span>
    </label>`).join('');

  return `
    <section id="quote" style="background:#FFFFFF;border:2px solid ${BRAND};border-radius:12px;padding:20px 24px;margin-bottom:24px;">
      ${quote.note ? `<p style="margin:0 0 12px;padding:10px 12px;background:#FDF3E7;border:1px solid #F0C998;border-radius:8px;font-size:14px;"><strong>${e(quote.note.title)}.</strong> ${e(quote.note.body)}</p>` : ''}
      <h3 style="margin:0 0 6px;font-size:18px;">Want ${name} to quote these repairs?</h3>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:${MUTED};">
        Tick what you'd like priced. We'll pass those items, the photos, and your name, address and contact
        details to ${name}, who will get in touch to arrange a free quote. Nothing is booked until you say so.
      </p>
      <form method="post" action="${e(quote.action)}">
        ${boxes}
        <label style="display:block;margin-top:14px;font-size:13px;color:${MUTED};">Best phone number (optional)
          <input name="phone" type="tel" maxlength="40" style="display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:10px;border:1px solid ${RULE};border-radius:8px;font-size:15px;" />
        </label>
        <label style="display:block;margin-top:10px;font-size:13px;color:${MUTED};">Anything they should know? (optional)
          <textarea name="message" rows="3" maxlength="1000" style="display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:10px;border:1px solid ${RULE};border-radius:8px;font-size:15px;font-family:inherit;"></textarea>
        </label>
        <button type="submit" style="margin-top:14px;background:${BRAND};color:#FFFFFF;border:0;border-radius:8px;padding:12px 22px;font-size:15px;font-weight:600;cursor:pointer;">
          Ask ${name} for a quote
        </button>
      </form>
    </section>`;
}

export function renderReportHtml(model, { quote } = {}) {
  const meta = [
    ['Prepared for', model.customerName],
    model.address && ['Property', model.address],
    ['Completed', model.completedOn],
    model.inspectorName && ['Inspector', model.inspectorName],
    model.orderNumber && ['Order', model.orderNumber],
  ].filter(Boolean).map(([k, v]) =>
    `<div><div style="color:${MUTED};font-size:12px;">${e(k)}</div><div style="font-weight:600;">${e(v)}</div></div>`).join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="robots" content="noindex,nofollow" />
<title>Home Health Check — ${e(model.customerName)}</title>
</head>
<body style="margin:0;padding:0;background:#F5F7FA;font-family:${FONT};color:${INK};">
  <div style="max-width:760px;margin:0 auto;padding:24px 20px 48px;">
    <header style="background:${BRAND};color:#FFFFFF;border-radius:12px;padding:28px 24px;margin-bottom:24px;">
      <p style="margin:0;font-size:12px;letter-spacing:.14em;text-transform:uppercase;opacity:.85;">${e(model.companyName)}</p>
      <h1 style="margin:8px 0 0;font-size:30px;line-height:1.2;">Home Health Check</h1>
      <p style="margin:10px 0 0;font-size:15px;opacity:.92;">${e(model.tagline)}</p>
    </header>

    <div style="background:#FFFFFF;border:1px solid ${RULE};border-radius:12px;padding:20px 24px;margin-bottom:24px;">
      <div style="display:flex;flex-wrap:wrap;gap:20px 40px;font-size:14px;">${meta}</div>
      <p style="margin:14px 0 0;font-size:13px;"><a href="${e(model.links.pdfPath)}" style="color:${BRAND};font-weight:600;">Download this report as a PDF</a></p>
    </div>

    ${model.narrative.length ? `<section style="background:#FFFFFF;border:1px solid ${RULE};border-radius:12px;padding:22px 24px;margin-bottom:24px;">
      ${model.narrative.map((p) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.65;">${e(p)}</p>`).join('')}
    </section>` : ''}

    ${summaryStrip(model)}
    ${quote?.flash ? quoteBlock(model, quote) : ''}
    ${model.sections.map((s) => sectionBlock(s, model)).join('')}
    ${quote?.flash ? '' : quoteBlock(model, quote)}

    <section style="background:#FFFFFF;border:1px solid ${RULE};border-radius:12px;padding:20px 24px;">
      <h3 style="margin:0 0 12px;font-size:18px;">What happens next</h3>
      <ul style="margin:0;padding-left:20px;font-size:14px;line-height:1.7;">
        ${model.nextSteps.map((s) => `<li>${e(s)}</li>`).join('')}
      </ul>
    </section>

    <p style="margin:24px 0 0;font-size:12px;color:${MUTED};line-height:1.6;">
      We reviewed ${model.itemsReviewed} of ${model.itemsOnChecklist} checklist points during this visit.
      Items not listed above were not reviewed. A Home Health Check is a visual walkthrough, not a home inspection report.
    </p>
  </div>
</body>
</html>`;
}

/** A small standalone page — "not found", "too many requests" and the like. */
export function renderNotice(title, body, status = 200) {
  return {
    status,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" /><meta name="robots" content="noindex,nofollow" />
<title>${e(title)}</title></head>
<body style="margin:0;background:#F5F7FA;font-family:${FONT};color:${INK};">
  <div style="max-width:460px;margin:12vh auto;padding:32px;background:#FFFFFF;border:1px solid ${RULE};border-radius:16px;text-align:center;">
    <h1 style="margin:0;font-size:20px;">${e(title)}</h1>
    <p style="margin:10px 0 0;font-size:14px;line-height:1.6;color:${MUTED};">${e(body)}</p>
  </div>
</body></html>`,
  };
}

// ------------------------------------------------------------------ email

export const reportEmailSubject = (model) => `Your Home Health Check report — ${model.completedOn}`;

export function renderEmailHtml(model) {
  const url = model.links.url;
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#F5F7FA;font-family:${FONT};color:${INK};">
  <div style="max-width:600px;margin:0 auto;padding:24px 20px 40px;">
    <div style="background:${BRAND};color:#FFFFFF;border-radius:12px;padding:24px;">
      <p style="margin:0;font-size:12px;letter-spacing:.14em;text-transform:uppercase;opacity:.85;">${e(model.companyName)}</p>
      <h1 style="margin:8px 0 0;font-size:24px;">Your Home Health Check is ready</h1>
    </div>
    <p style="font-size:15px;line-height:1.6;margin:24px 0 0;">Hi ${e(model.customerName)},</p>
    <p style="font-size:15px;line-height:1.6;">
      Thanks for having us out${model.inspectorName ? ` — ${e(model.inspectorName)} enjoyed meeting you` : ''}.
      Your Home Health Check report is attached as a PDF, with photos of everything we noted.
    </p>
    <div style="border:1px solid ${RULE};border-radius:10px;background:#FFFFFF;padding:18px 20px;margin:20px 0;">
      ${model.counts.red ? `<p style="margin:0 0 10px;font-size:15px;"><strong style="color:#C42B1C;">${model.counts.red} safety item${model.counts.red === 1 ? '' : 's'} worth looking at soon.</strong></p>` : ''}
      <p style="margin:0;font-size:15px;line-height:1.6;">
        We found <strong>${model.opportunities}</strong> ${model.opportunities === 1 ? 'repair' : 'repairs'} worth your attention.
      </p>
    </div>
    ${url ? `<p style="margin:20px 0;"><a href="${e(url)}"
       style="display:inline-block;background:${BRAND};color:#FFFFFF;text-decoration:none;padding:12px 22px;border-radius:8px;font-size:15px;font-weight:600;">
       View your report online</a></p>` : ''}
    ${model.handyman.enabled && model.opportunities ? `<p style="font-size:15px;line-height:1.6;">
      Want help with the repairs? ${e(model.handyman.name)} can quote them for you${url ? ' — use the button on your online report' : ''}${model.handyman.phone ? `, or call ${e(model.handyman.phone)}` : ''}.
    </p>` : ''}
    <p style="font-size:15px;line-height:1.6;">Questions about anything in the report? Just reply to this email.</p>
    <p style="font-size:15px;line-height:1.6;margin-bottom:0;">— The team at ${e(model.companyName)}</p>
  </div>
</body></html>`;
}

export function renderEmailText(model) {
  const lines = [
    `Hi ${model.customerName},`,
    '',
    'Thanks for having us out. Your Home Health Check report is attached as a PDF, with photos of everything we noted.',
    '',
  ];
  if (model.counts.red) lines.push(`${model.counts.red} safety item(s) worth looking at soon.`);
  lines.push(`We found ${model.opportunities} ${model.opportunities === 1 ? 'repair' : 'repairs'} worth your attention.`);
  if (model.links.url) lines.push('', `View your report online: ${model.links.url}`);
  if (model.handyman.enabled && model.opportunities) {
    lines.push('', `Want help with the repairs? ${model.handyman.name} can quote them for you` +
      `${model.links.url ? ' — use the button on your online report' : ''}` +
      `${model.handyman.phone ? `, or call ${model.handyman.phone}` : ''}.`);
  }
  lines.push('', 'Questions about anything in the report? Just reply to this email.', '', `— The team at ${model.companyName}`);
  return lines.join('\n');
}

// --------------------------------------------------------------- referral

/**
 * What Mr. Handyman receives. Written for whoever picks it up at the handyman
 * office: who, where, how to reach them, what to quote, and that the homeowner
 * agreed to being contacted.
 */
export function renderReferral(check, model, { findings, source, phone, message }) {
  const viaHomeowner = source === 'homeowner';
  const subject = `Quote request — ${model.customerName}${model.address ? `, ${model.address}` : ''}`;
  const contact = [
    ['Homeowner', model.customerName],
    ['Property', model.address],
    ['Phone', phone || check.customer_phone],
    ['Email', check.customer_email],
    ['Inspector', model.inspectorName],
    ['Walkthrough', model.completedOn],
  ].filter(([, v]) => v);

  const intro = viaHomeowner
    ? `${model.customerName} asked for a quote from their ${model.companyName} Home Health Check report.`
    : `${model.customerName} agreed at their ${model.companyName} Home Health Check to be contacted about these repairs.`;

  const items = findings.map((f) => ({
    label: f.label,
    bucket: f.bucket === 'red' ? 'Urgent safety issue' : 'Recommended repair',
    note: f.note,
    repair: f.suggested_repair,
    photos: (f.photos || []).map((p) => model.links.photoUrl(p.id)).filter(Boolean),
  }));

  const text = [
    intro,
    '',
    ...contact.map(([k, v]) => `${k}: ${v}`),
    ...(message ? ['', `Homeowner's note: ${message}`] : []),
    '',
    'Repairs to quote:',
    ...items.flatMap((i) => [
      `  • [${i.bucket}] ${i.label}`,
      ...(i.note ? [`      Seen: ${i.note}`] : []),
      ...(i.repair ? [`      Usual fix: ${i.repair}`] : []),
      ...i.photos.map((p) => `      Photo: ${p}`),
    ]),
    ...(model.links.url ? ['', `Full report: ${model.links.url}`] : []),
    '',
    `Sent from ${model.companyName}. Please contact the homeowner directly to arrange the quote.`,
  ].join('\n');

  const html = `<!doctype html><html><body style="margin:0;background:#F5F7FA;font-family:${FONT};color:${INK};">
  <div style="max-width:640px;margin:0 auto;padding:24px 20px 40px;">
    <h1 style="font-size:22px;margin:0 0 8px;">Quote request: ${e(model.customerName)}</h1>
    <p style="font-size:15px;line-height:1.6;margin:0 0 16px;">${e(intro)}</p>
    <table style="border-collapse:collapse;font-size:14px;margin-bottom:16px;">
      ${contact.map(([k, v]) => `<tr><td style="padding:3px 16px 3px 0;color:${MUTED};">${e(k)}</td><td style="padding:3px 0;font-weight:600;">${e(v)}</td></tr>`).join('')}
    </table>
    ${message ? `<p style="font-size:14px;line-height:1.6;background:#FFFFFF;border:1px solid ${RULE};border-radius:8px;padding:12px;"><strong>Homeowner's note:</strong> ${e(message)}</p>` : ''}
    <h2 style="font-size:17px;margin:20px 0 10px;">Repairs to quote</h2>
    ${items.map((i) => `
      <div style="background:#FFFFFF;border:1px solid ${RULE};border-radius:8px;padding:14px;margin-bottom:10px;">
        <div style="font-size:12px;color:${MUTED};text-transform:uppercase;letter-spacing:.04em;">${e(i.bucket)}</div>
        <div style="font-size:16px;font-weight:700;margin-top:2px;">${e(i.label)}</div>
        ${i.note ? `<p style="margin:8px 0 0;font-size:14px;line-height:1.5;"><strong>Seen:</strong> ${e(i.note)}</p>` : ''}
        ${i.repair ? `<p style="margin:6px 0 0;font-size:14px;line-height:1.5;"><strong>Usual fix:</strong> ${e(i.repair)}</p>` : ''}
        ${i.photos.length ? `<p style="margin:6px 0 0;font-size:13px;">${i.photos.map((p, n) => `<a href="${e(p)}">Photo ${n + 1}</a>`).join(' · ')}</p>` : ''}
      </div>`).join('')}
    ${model.links.url ? `<p style="font-size:14px;"><a href="${e(model.links.url)}">Open the full report</a></p>` : ''}
    <p style="font-size:13px;color:${MUTED};line-height:1.6;">Sent from ${e(model.companyName)}. Please contact the homeowner directly to arrange the quote.</p>
  </div></body></html>`;

  return { subject, text, html };
}
