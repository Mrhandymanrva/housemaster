/**
 * Home Health Check — the four buckets and the rules every surface shares.
 *
 * One copy, used by the server (report, PDF, emails), the phone and the
 * desktop, the same way roles.js is shared: it lives inside field/app/ so the
 * phone gets it from the static mount it already has.
 *
 * Every finding lands in exactly one bucket. BUCKET_ORDER is the order they
 * are shown everywhere, so a homeowner reads the safety issue first and the
 * good news last.
 */

export const BUCKET_ORDER = ['red', 'purple', 'yellow', 'green'];

export const BUCKETS = {
  red: {
    key: 'red',
    label: 'Urgent Safety Issue',
    guidance: 'Potential safety concern requiring prompt attention.',
    color: '#C42B1C',
    onColor: '#FFFFFF',
    opportunity: true,
  },
  purple: {
    key: 'purple',
    label: 'Recommended Repair',
    guidance: 'Action recommended in the near future.',
    color: '#6B3FA0',
    onColor: '#FFFFFF',
    opportunity: true,
  },
  yellow: {
    key: 'yellow',
    label: 'Monitor',
    guidance: 'Monitor over the next 6-12 months.',
    color: '#B8860B',
    onColor: '#FFFFFF',
    opportunity: false,
  },
  green: {
    key: 'green',
    label: 'Looks Great',
    guidance: 'No action required.',
    color: '#2E7D32',
    onColor: '#FFFFFF',
    opportunity: false,
  },
};

export const ZONE_ORDER = ['interior', 'exterior'];
export const ZONE_LABELS = { interior: 'Interior Review', exterior: 'Exterior Review' };

export const STATUS_LABELS = {
  in_progress: 'Walkthrough in progress',
  completed: 'Ready to send',
  sent: 'Report sent',
};

/**
 * What the homeowner's report link shows. A sent report that was reopened to
 * fix something is "updating" until it is sent again, not missing: the
 * homeowner already has the email, and a "couldn't find it" page reads like
 * the report was withdrawn.
 */
export function homeownerLinkState(check) {
  if (!check) return 'missing';
  if (check.status === 'sent') return 'live';
  return check.sent_at ? 'updating' : 'missing';
}

/** The newest report email attempt, sent or failed, or null. */
export function lastReportDelivery(check) {
  const tries = (check.deliveries || []).filter((d) => d.channel === 'report');
  return tries.length ? tries[tries.length - 1] : null;
}

export const isBucket = (b) => typeof b === 'string' && Object.prototype.hasOwnProperty.call(BUCKETS, b);
export const bucketOf = (b) => BUCKETS[b] || BUCKETS.green;

/** Red and Purple are repairs worth doing — the ones that can go to Mr. Handyman. */
export const isOpportunity = (b) => bucketOf(b).opportunity;

/** Report order: most urgent first, then interior before exterior, then the order they were noted. */
export function sortFindings(findings = []) {
  return [...findings].sort((a, b) =>
    BUCKET_ORDER.indexOf(a.bucket) - BUCKET_ORDER.indexOf(b.bucket)
    || ZONE_ORDER.indexOf(a.zone) - ZONE_ORDER.indexOf(b.zone)
    || String(a.created_at || '').localeCompare(String(b.created_at || '')));
}

export function countByBucket(findings = []) {
  const out = { red: 0, purple: 0, yellow: 0, green: 0 };
  for (const f of findings) if (isBucket(f.bucket)) out[f.bucket] += 1;
  return out;
}

/** Red + Purple only. Twelve things in great shape is zero opportunities. */
export const opportunities = (findings = []) => sortFindings(findings.filter((f) => isOpportunity(f.bucket)));

/** The opportunities the inspector has left ticked for the referral. */
export const referredFindings = (findings = []) => opportunities(findings).filter((f) => f.refer !== false);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (v) => typeof v === 'string' && EMAIL.test(v.trim());

/**
 * Why a report cannot go out yet. The phone greys the Send button with the
 * exact list the server enforces, so the two can never disagree.
 */
export function sendBlockers(check) {
  const out = [];
  if (!check.findings?.length) out.push('No findings yet — grade at least one item before sending.');
  if (!check.customer_email) out.push('No homeowner email to send the report to.');
  else if (!isEmail(check.customer_email)) out.push(`"${check.customer_email}" is not a valid email address.`);
  return out;
}

/** Why a referral cannot go to Mr. Handyman yet. */
export function referralBlockers(check, settings = {}) {
  const out = [];
  if (!settings.handyman_enabled) out.push('Mr. Handyman referrals are switched off in Settings → Health Check.');
  else if (!isEmail(settings.handyman_email || '')) out.push('No Mr. Handyman email address is saved in Settings → Health Check.');
  if (!check.referral_consent_at) out.push('The homeowner has not agreed to their details being shared.');
  if (!referredFindings(check.findings).length) out.push('No repairs are ticked to refer.');
  return out;
}

/**
 * Setup gaps that keep THIS report from offering the homeowner a Mr. Handyman
 * quote. Empty when the report has no repairs on it: there is nothing to quote,
 * so nothing is missing. These are Settings problems, not inspector problems,
 * so each one says where it is fixed.
 */
export function quoteOfferGaps(check, settings = {}) {
  const repairs = (check.findings || []).filter((f) => isOpportunity(f.bucket)).length;
  if (!repairs) return [];
  const name = String(settings.handyman_name || '').trim() || 'Mr. Handyman';
  const items = `${repairs} repair${repairs === 1 ? '' : 's'}`;
  const out = [];
  if (!settings.handyman_enabled) {
    out.push(`This report will not offer a ${name} quote on its ${items}: "Offer repairs to ${name}" is switched off in Settings → Health Check.`);
  } else if (!isEmail(settings.handyman_email || '')) {
    out.push(`Quote requests from this report have nowhere to go: no ${name} email is saved in Settings → Health Check.`);
  }
  if (!String(settings.public_url || '').trim()) {
    out.push('The report email and PDF cannot link to the online report, where the quote button is: "Address of this app" is blank in Settings → Health Check.');
  }
  return out;
}
