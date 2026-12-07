/**
 * Sending things out of a Home Health Check.
 *
 *   report    the PDF to the homeowner. Only this decides "sent".
 *   referral  the repairs the homeowner agreed to share, to Mr. Handyman.
 *
 * Every attempt is written to the check's `deliveries`, sent or failed, so a
 * failure stays visible and can be retried rather than disappearing into a log.
 */
import { sendEmail, emailStatus } from '../lib/email.js';
import { referralBlockers, referredFindings, sendBlockers, quoteOfferGaps, isOpportunity, isEmail } from '../../field/app/hhcBuckets.js';
import { buildReportModel } from './reportModel.js';
import { renderReportPdf, reportFileName } from './reportPdf.js';
import { renderEmailHtml, renderEmailText, reportEmailSubject, renderReferral } from './reportHtml.js';
import { addDeliveries, addQuoteRequest, getSettings, readPhoto, QUOTE_REQUEST_LIMIT } from './store.js';

export const senderOf = (settings) => ({ from: settings.email_from || '', replyTo: settings.email_reply_to || '' });

/** What the phone needs to grey out its buttons with the server's own reasons. */
export function deliveryStatus(check, settings) {
  const email = emailStatus(senderOf(settings));
  return {
    email,
    sendBlockers: [...sendBlockers(check), ...(email.configured ? [] : [email.detail])],
    referralBlockers: [...referralBlockers(check, settings), ...(email.configured ? [] : [email.detail])],
    quoteGaps: quoteOfferGaps(check, settings),
  };
}

export async function buildPdf(check, settings) {
  const model = buildReportModel(check, settings);
  const pdf = await renderReportPdf(model, async (photoId) => (await readPhoto(check.id, photoId))?.bytes);
  return { model, pdf, fileName: reportFileName(model) };
}

/**
 * Email the report. `emailOverride` is an address the homeowner gave at the
 * door; it is saved on the check by the caller before this runs.
 */
export async function sendReport(check, { force = false } = {}) {
  const settings = await getSettings();
  const blockers = deliveryStatus(check, settings).sendBlockers;
  if (check.status === 'sent' && !force) {
    blockers.push('This report has already been sent. Use "Send again" if the homeowner needs another copy.');
  }
  if (blockers.length) return { ok: false, blockers, check };

  let built;
  try {
    built = await buildPdf(check, settings);
  } catch (err) {
    // The attachment IS the deliverable. An email promising a PDF with none attached is worse than no email.
    const updated = await addDeliveries(check.id, [{
      channel: 'report', status: 'failed', target: check.customer_email,
      detail: `The PDF could not be built: ${err.message}`,
    }]);
    return { ok: false, blockers: [`The PDF could not be built: ${err.message}`], check: updated };
  }

  const { model, pdf, fileName } = built;
  const result = await sendEmail({
    to: check.customer_email,
    subject: reportEmailSubject(model),
    html: renderEmailHtml(model),
    text: renderEmailText(model),
    attachments: [{ filename: fileName, content: pdf, contentType: 'application/pdf' }],
  }, senderOf(settings));

  const updated = await addDeliveries(check.id, [{
    channel: 'report',
    status: result.ok ? 'sent' : 'failed',
    target: check.customer_email,
    provider_id: result.messageId || null,
    detail: result.error || null,
  }], { markSent: result.ok });

  return { ok: result.ok, blockers: result.ok ? [] : [result.error || 'The report email did not go.'], check: updated };
}

/**
 * Send repairs to Mr. Handyman.
 *
 *   source 'inspector'  the repairs ticked on the phone, after the homeowner
 *                       agreed at the door (referral_consent_at)
 *   source 'homeowner'  what the homeowner ticked on their own report link —
 *                       asking is the consent
 */
export async function sendReferral(check, { source = 'inspector', findingIds, phone, message } = {}) {
  const settings = await getSettings();
  const email = emailStatus(senderOf(settings));

  let findings;
  let blockers;
  if (source === 'homeowner') {
    const wanted = new Set(findingIds || []);
    findings = (check.findings || []).filter((f) => wanted.has(f.id) && isOpportunity(f.bucket));
    blockers = [];
    if (!settings.handyman_enabled || !isEmail(settings.handyman_email || '')) blockers.push('Quote requests are not switched on.');
    if (!findings.length) blockers.push('Tick at least one repair to get a quote on.');
    if ((check.quote_requests || []).length >= QUOTE_REQUEST_LIMIT) {
      blockers.push('We already have your requests — someone will be in touch.');
    }
  } else {
    findings = referredFindings(check.findings);
    blockers = referralBlockers(check, settings);
  }
  if (!email.configured) blockers.push(email.detail);
  if (blockers.length) return { ok: false, blockers, check };

  const model = buildReportModel(check, settings);
  const msg = renderReferral(check, model, { findings, source, phone, message });
  const result = await sendEmail({ to: settings.handyman_email, ...msg }, senderOf(settings));

  let updated = check;
  if (source === 'homeowner') {
    updated = await addQuoteRequest(check.id, {
      finding_ids: findings.map((f) => f.id),
      phone: phone || null,
      message: message || null,
      sent: result.ok,
    });
  }
  updated = await addDeliveries(check.id, [{
    channel: source === 'homeowner' ? 'quote_request' : 'referral',
    status: result.ok ? 'sent' : 'failed',
    target: settings.handyman_email,
    provider_id: result.messageId || null,
    detail: result.error || `${findings.length} repair${findings.length === 1 ? '' : 's'}`,
  }]);

  return { ok: result.ok, blockers: result.ok ? [] : [result.error || 'The referral email did not go.'], check: updated };
}
