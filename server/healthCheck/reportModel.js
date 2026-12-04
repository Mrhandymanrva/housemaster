/**
 * One report model, several renderers.
 *
 * The page behind the homeowner's link, the emailed PDF and the copy the office
 * opens on the desktop must show the same report. Building it once, here, is
 * what keeps them from drifting apart.
 */
import {
  BUCKET_ORDER, bucketOf, countByBucket, isOpportunity, sortFindings, referredFindings,
} from '../../field/app/hhcBuckets.js';
import { buildNarrative } from './narrative.js';

export const TAGLINE = "A clear look at how your home is holding up — and what's worth doing about it.";

export function formatDate(value) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
}

/** Strip a trailing slash so `${base}/r/...` never doubles one. */
export const cleanBase = (url) => String(url || '').trim().replace(/\/+$/, '');

export function reportLinks(check, settings = {}) {
  const base = cleanBase(settings.public_url);
  const path = `/r/${encodeURIComponent(check.public_token)}`;
  return {
    path,
    url: base ? `${base}${path}` : '',
    pdfPath: `${path}/report.pdf`,
    photoPath: (photoId) => `${path}/photos/${encodeURIComponent(photoId)}`,
    photoUrl: (photoId) => (base ? `${base}${path}/photos/${encodeURIComponent(photoId)}` : ''),
  };
}

function nextSteps(check, counts, handyman) {
  const steps = [];
  if (counts.red) {
    steps.push(`Deal with the ${counts.red === 1 ? 'safety item' : `${counts.red} safety items`} first — ` +
      'we recommend a qualified professional take care of them promptly.');
  }
  if (counts.red + counts.purple > 0) {
    if (handyman.enabled) {
      steps.push(`Want help with the repairs? ${handyman.name} can quote any of them — ` +
        `${handyman.phone ? `call ${handyman.phone}, or ` : ''}use the request button on your online report.`);
    }
    steps.push('No rush on the rest — this report is yours to plan from. Nothing here expires.');
  } else {
    steps.push('Nothing needs attention right now. Keep this report for your records.');
  }
  steps.push('Questions about anything on this report? Reply to the email or give us a call.');
  return steps;
}

export function buildReportModel(check, settings = {}) {
  const findings = sortFindings(check.findings || []);
  const counts = countByBucket(findings);
  const opps = findings.filter((f) => isOpportunity(f.bucket)).length;
  const handyman = {
    enabled: Boolean(settings.handyman_enabled),
    name: settings.handyman_name || 'Mr. Handyman',
    phone: settings.handyman_phone || '',
  };

  const sections = BUCKET_ORDER.map((bucket) => ({
    ...bucketOf(bucket),
    findings: findings.filter((f) => f.bucket === bucket),
  })).filter((s) => s.findings.length);

  return {
    checkId: check.id,
    companyName: (settings.company_name || '').trim() || 'HouseMaster',
    companyPhone: settings.company_phone || '',
    tagline: TAGLINE,
    customerName: check.customer_name || 'Homeowner',
    address: check.property_address || '',
    inspectorName: check.inspector_name || '',
    orderNumber: check.order_number || '',
    completedOn: formatDate(check.completed_at || check.sent_at || check.started_at),
    itemsReviewed: findings.length,
    itemsOnChecklist: (check.checklist || []).length,
    counts,
    opportunities: opps,
    referred: referredFindings(findings),
    sections,
    narrative: buildNarrative({ ...check, findings }),
    nextSteps: nextSteps(check, counts, handyman),
    handyman,
    links: reportLinks(check, settings),
  };
}
