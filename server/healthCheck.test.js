/** Run with: node server/healthCheck.test.js
 *
 * The Home Health Check pieces that need no database: the bucket rules the
 * phone and server share, the narrative, the report model, the HTML and PDF
 * renderers, the referral email and the email MIME. The routes are checked in
 * routes.test.js like every other router.
 */
import assert from 'node:assert/strict';
import {
  sendBlockers, referralBlockers, referredFindings, countByBucket, sortFindings, isOpportunity, isEmail,
  quoteOfferGaps, homeownerLinkState, lastReportDelivery,
} from '../field/app/hhcBuckets.js';
import { deliveryStatus } from './healthCheck/delivery.js';
import { buildNarrative, readableList } from './healthCheck/narrative.js';
import { buildReportModel, reportLinks } from './healthCheck/reportModel.js';
import { renderReportHtml, renderEmailHtml, renderEmailText, renderReferral, escapeHtml } from './healthCheck/reportHtml.js';
import { renderReportPdf, reportFileName } from './healthCheck/reportPdf.js';
import { buildMime, emailStatus, bareAddress } from './lib/email.js';

let pass = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);
const section = (name) => tests.push([name, null]);

const finding = (over) => ({
  id: over.id || `f-${Math.random().toString(36).slice(2, 8)}`,
  item_id: 'int_smoke_co', zone: 'interior', section: 'Safety & Systems', label: 'Smoke & CO alarms',
  bucket: 'green', note: null, refer: false, photos: [], created_at: '2026-12-01T15:00:00Z', ...over,
});

const check = (over = {}) => ({
  id: '11111111-1111-1111-1111-111111111111',
  public_token: 'tok_abcdefghijklmnopqrstuv',
  status: 'completed',
  customer_name: 'Pat Example',
  customer_email: 'pat@example.com',
  customer_phone: '804-555-0100',
  property_address: '12 Elm St, Richmond, VA',
  inspector_name: 'Jordan Inspector',
  order_number: '4512',
  checklist: Array.from({ length: 26 }, (_, i) => ({ id: `i${i}` })),
  findings: [
    finding({ id: 'a', bucket: 'red', label: 'Smoke & CO alarms', note: 'Alarm in hall dated 2009.', refer: true, photos: [{ id: '22222222-2222-2222-2222-222222222222' }] }),
    finding({ id: 'b', bucket: 'purple', zone: 'exterior', section: 'Roofline & Drainage', label: 'Gutters & downspouts', refer: true, suggested_repair: 'Clean gutters.' }),
    finding({ id: 'c', bucket: 'purple', label: 'Tub, shower & sink caulking', refer: false }),
    finding({ id: 'd', bucket: 'yellow', label: 'Tile & grout' }),
    finding({ id: 'e', bucket: 'green', label: 'Interior doors' }),
  ],
  started_at: '2026-12-01T15:00:00Z',
  completed_at: '2026-12-01T15:07:00Z',
  ...over,
});

const settings = (over = {}) => ({
  company_name: 'HouseMaster Richmond', public_url: 'https://ops.example.com/',
  handyman_enabled: true, handyman_name: 'Mr. Handyman', handyman_email: 'office@handyman.example', handyman_phone: '804-555-0199',
  ...over,
});

section('buckets');

t('red and purple are repairs; yellow and green are not', () => {
  assert.deepEqual(['red', 'purple', 'yellow', 'green'].map(isOpportunity), [true, true, false, false]);
});

t('counts and orders findings most urgent first, interior before exterior', () => {
  const c = check();
  assert.deepEqual(countByBucket(c.findings), { red: 1, purple: 2, yellow: 1, green: 1 });
  assert.deepEqual(sortFindings(c.findings).map((f) => f.id), ['a', 'c', 'b', 'd', 'e']);
});

t('only ticked repairs are referred — never a Monitor or Looks Great item', () => {
  const c = check();
  c.findings.find((f) => f.id === 'd').refer = true;   // a stale flag on a non-repair must not leak
  assert.deepEqual(referredFindings(c.findings).map((f) => f.id), ['a', 'b']);
});

t('a report cannot go without findings or a real address', () => {
  assert.deepEqual(sendBlockers(check()), []);
  assert.equal(sendBlockers(check({ findings: [] })).length, 1);
  assert.match(sendBlockers(check({ customer_email: '' }))[0], /No homeowner email/);
  assert.match(sendBlockers(check({ customer_email: 'pat@' }))[0], /not a valid email/);
});

t('a referral needs the switch, an address, consent and something ticked', () => {
  const ok = check({ referral_consent_at: '2026-12-01T15:08:00Z' });
  assert.deepEqual(referralBlockers(ok, settings()), []);
  assert.match(referralBlockers(ok, settings({ handyman_enabled: false })).join(), /switched off/);
  assert.match(referralBlockers(ok, settings({ handyman_email: '' })).join(), /No Mr. Handyman email/);
  assert.match(referralBlockers(check(), settings()).join(), /not agreed/);
  const none = check({ referral_consent_at: 'x', findings: check().findings.map((f) => ({ ...f, refer: false })) });
  assert.match(referralBlockers(none, settings()).join(), /No repairs are ticked/);
});

t('the quote-offer warning names each missing setting, and only those', () => {
  // Fully set up: nothing to warn about.
  assert.deepEqual(quoteOfferGaps(check(), settings()), []);

  // The switch off: the 12-repair report in the field had exactly this.
  const off = quoteOfferGaps(check(), settings({ handyman_enabled: false }));
  assert.equal(off.length, 1);
  assert.match(off[0], /will not offer a Mr\. Handyman quote on its 3 repairs/);
  assert.match(off[0], /switched off in Settings → Health Check/);

  // On, but no inbox (or a broken one): requests would have nowhere to go.
  for (const handyman_email of ['', 'office at handyman']) {
    const g = quoteOfferGaps(check(), settings({ handyman_email }));
    assert.equal(g.length, 1, handyman_email);
    assert.match(g[0], /no Mr\. Handyman email is saved/);
  }

  // No app address: the email and PDF cannot link to the quote button.
  const blank = quoteOfferGaps(check(), settings({ public_url: '  ' }));
  assert.equal(blank.length, 1);
  assert.match(blank[0], /"Address of this app" is blank/);

  // Both gaps at once are both reported; the off switch hides the email gap,
  // because an inbox does nothing while the offer is off.
  const both = quoteOfferGaps(check(), settings({ handyman_enabled: false, handyman_email: '', public_url: '' }));
  assert.equal(both.length, 2);
  assert.match(both.join(' '), /switched off/);
  assert.match(both.join(' '), /Address of this app/);

  // The name in Settings is the name in the warning.
  assert.match(quoteOfferGaps(check(), settings({ handyman_enabled: false, handyman_name: 'Handy Co' }))[0],
    /offer a Handy Co quote.*"Offer repairs to Handy Co"/);
});

t('the homeowner link: live when sent, updating when reopened after sending, missing before', () => {
  assert.equal(homeownerLinkState(null), 'missing');
  assert.equal(homeownerLinkState(check({ status: 'completed' })), 'missing', 'never sent: nothing to show yet');
  assert.equal(homeownerLinkState(check({ status: 'sent', sent_at: '2026-12-07T15:00:00Z' })), 'live');
  // Reopened to fix: the homeowner already has the email, so the report is not "missing".
  for (const status of ['in_progress', 'completed']) {
    assert.equal(homeownerLinkState(check({ status, sent_at: '2026-12-07T15:00:00Z' })), 'updating', status);
  }
});

t('the newest report email attempt decides whether the phone flags a failure', () => {
  assert.equal(lastReportDelivery(check()), null);
  const d = (channel, status, at) => ({ channel, status, at, target: 'pat@example.com' });
  // A failure later fixed by a resend is not a failure any more; a referral never counts.
  const fixed = check({ deliveries: [d('report', 'failed', '1'), d('report', 'sent', '2'), d('referral', 'failed', '3')] });
  assert.equal(lastReportDelivery(fixed).status, 'sent');
  const broke = check({ deliveries: [d('report', 'sent', '1'), d('report', 'failed', '2')] });
  assert.equal(lastReportDelivery(broke).status, 'failed');
});

t('no warning when the report has nothing to quote', () => {
  const fine = check({ findings: check().findings.filter((f) => !isOpportunity(f.bucket)) });
  assert.ok(fine.findings.length > 0, 'still has findings, just no repairs');
  assert.deepEqual(quoteOfferGaps(fine, settings({ handyman_enabled: false, public_url: '' })), []);
  assert.deepEqual(quoteOfferGaps(check({ findings: [] }), {}), []);
  const one = check({ findings: [check().findings[1]] });
  assert.match(quoteOfferGaps(one, settings({ handyman_enabled: false }))[0], /on its 1 repair:/);
});

t('the phone and desktop get the warning with every check they load', () => {
  const s = settings({ handyman_enabled: false });
  assert.deepEqual(deliveryStatus(check(), s).quoteGaps, quoteOfferGaps(check(), s));
  assert.deepEqual(deliveryStatus(check(), settings()).quoteGaps, []);
});

t('email check refuses what is not an address', () => {
  for (const good of ['a@b.co', ' pat@example.com ']) assert.ok(isEmail(good), good);
  for (const badOne of ['', 'pat', 'pat@', '@x.com', 'a b@c.com', null]) assert.ok(!isEmail(badOne), String(badOne));
});

section('narrative');

t('reads lists the way a person writes them', () => {
  assert.equal(readableList(['a']), 'a');
  assert.equal(readableList(['a', 'b']), 'a and b');
  assert.equal(readableList(['a', 'b', 'c']), 'a, b and c');
});

t('says what was found, safety first, and never offers to do the work', () => {
  const text = buildNarrative(check()).join('\n');
  assert.match(text, /Jordan Inspector reviewed 5 areas/);
  assert.match(text, /3 things stood out/);
  assert.match(text, /One item is flagged as a safety concern: smoke & CO alarms/);
  assert.match(text, /2 items are worth putting on your list/);
  assert.match(text, /qualified professional/);
  // An inspector does not schedule repairs; the old handyman copy did.
  assert.doesNotMatch(text, /on the schedule|we will fix|we'll fix|book you/i);
});

t('all good says so plainly', () => {
  const text = buildNarrative(check({ findings: [finding({ bucket: 'green' })] })).join('\n');
  assert.match(text, /nothing needs attention right now/);
  assert.doesNotMatch(text, /safety concern/);
});

section('report');

t('the model carries coverage, counts, links and the referral offer', () => {
  const m = buildReportModel(check(), settings());
  assert.equal(m.companyName, 'HouseMaster Richmond');
  assert.equal(m.itemsReviewed, 5);
  assert.equal(m.itemsOnChecklist, 26);
  assert.equal(m.opportunities, 3);
  assert.deepEqual(m.sections.map((s) => s.key), ['red', 'purple', 'yellow', 'green']);
  assert.equal(m.links.url, 'https://ops.example.com/r/tok_abcdefghijklmnopqrstuv');
  assert.ok(m.nextSteps.some((s) => /Mr\. Handyman can quote/.test(s)));
  const off = buildReportModel(check(), settings({ handyman_enabled: false }));
  assert.ok(!off.nextSteps.some((s) => /Handyman/.test(s)), 'no referral copy when switched off');
});

t('with no report address set there is no online link, not a broken one', () => {
  const links = reportLinks(check(), { public_url: '' });
  assert.equal(links.url, '');
  assert.equal(links.path, '/r/tok_abcdefghijklmnopqrstuv');
  assert.equal(links.photoUrl('x'), '');
  assert.doesNotMatch(renderEmailText(buildReportModel(check(), { public_url: '' })), /View your report online/);
});

t('the report escapes what the inspector typed', () => {
  const evil = check({ customer_name: '<script>alert(1)</script>', findings: [finding({ bucket: 'red', note: '"><img src=x onerror=alert(1)>' })] });
  const html = renderReportHtml(buildReportModel(evil, settings()), { quote: { enabled: true, action: '/r/x/quote' } });
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;script&gt;/);
  assert.equal(escapeHtml(`a&"'<>`), 'a&amp;&quot;&#39;&lt;&gt;');
});

t('the report shows photos from the token path and offers a quote on repairs only', () => {
  const html = renderReportHtml(buildReportModel(check(), settings()), { quote: { enabled: true, action: '/r/tok/quote' } });
  assert.match(html, /\/r\/tok_abcdefghijklmnopqrstuv\/photos\/22222222-2222-2222-2222-222222222222/);
  assert.match(html, /Want Mr\. Handyman to quote these repairs\?/);
  const boxes = html.match(/name="finding" value="([^"]+)"/g).map((s) => s.match(/value="([^"]+)"/)[1]);
  assert.deepEqual(boxes.sort(), ['a', 'b', 'c']);
  assert.doesNotMatch(html, /\$\d/, 'no prices anywhere on an inspector report');
});

t('no quote form when referrals are off, or when nothing needs fixing', () => {
  const off = renderReportHtml(buildReportModel(check(), settings({ handyman_enabled: false })), { quote: { enabled: true, action: '/q' } });
  assert.doesNotMatch(off, /name="finding"/);
  const fine = renderReportHtml(buildReportModel(check({ findings: [finding({})] }), settings()), { quote: { enabled: true, action: '/q' } });
  assert.doesNotMatch(fine, /name="finding"/);
});

t('the cover email links the report and mentions the handyman only when there is work', () => {
  const m = buildReportModel(check(), settings());
  assert.match(renderEmailHtml(m), /View your report online/);
  assert.match(renderEmailText(m), /Mr\. Handyman can quote/);
  const fine = buildReportModel(check({ findings: [finding({})] }), settings());
  assert.doesNotMatch(renderEmailText(fine), /Handyman/);
});

t('the referral names the homeowner, the repairs and how to reach them', () => {
  const c = check();
  const m = buildReportModel(c, settings());
  const msg = renderReferral(c, m, { findings: referredFindings(c.findings), source: 'inspector' });
  assert.match(msg.subject, /Quote request — Pat Example, 12 Elm St/);
  assert.match(msg.text, /agreed at their HouseMaster Richmond Home Health Check/);
  assert.match(msg.text, /Phone: 804-555-0100/);
  assert.match(msg.text, /\[Urgent safety issue\] Smoke & CO alarms/);
  assert.match(msg.text, /Usual fix: Clean gutters\./);
  assert.match(msg.text, /Photo: https:\/\/ops\.example\.com\/r\/tok_[^/]+\/photos\/2222/);
  assert.doesNotMatch(msg.text, /Tub, shower/, 'an unticked repair is not sent');
  const fromHome = renderReferral(c, m, { findings: [c.findings[2]], source: 'homeowner', phone: '804-555-0123', message: 'Mornings best' });
  assert.match(fromHome.text, /asked for a quote from their/);
  assert.match(fromHome.text, /Phone: 804-555-0123/);
  assert.match(fromHome.text, /Homeowner's note: Mornings best/);
});

// A 1x1 white JPEG — enough for pdfkit to have to decode and place a real image.
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
  'base64');

t('the PDF renders, photos and all, and survives a photo it cannot read', async () => {
  const m = buildReportModel(check(), settings());
  let asked = 0;
  const pdf = await renderReportPdf(m, async () => { asked++; return JPEG; });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 2000);
  assert.equal(asked, 1, 'one photo on the report, one read');
  assert.equal((pdf.toString('latin1').match(/\/Subtype \/Image/g) || []).length, 1, 'and it is drawn, not skipped');
  const broken = await renderReportPdf(m, async () => { throw new Error('gone'); });
  assert.equal(broken.subarray(0, 5).toString(), '%PDF-');
  assert.match(reportFileName(m), /^Home-Health-Check-Pat-Example-December-1-2026\.pdf$/);
});

t('a long report runs to more pages without dropping its footer onto a blank one', async () => {
  const many = check({ findings: Array.from({ length: 30 }, (_, i) => finding({ id: `x${i}`, bucket: i % 2 ? 'purple' : 'yellow', note: 'Noted. '.repeat(30) })) });
  const pdf = await renderReportPdf(buildReportModel(many, settings()));
  const pages = (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  assert.ok(pages >= 3 && pages <= 12, `expected a few pages, got ${pages}`);
});

section('email');

t('the MIME message carries both bodies and the attachment, subject encoded', () => {
  const mime = buildMime({
    to: 'pat@example.com', subject: 'Your report — December 1', html: '<p>hi</p>', text: 'hi',
    attachments: [{ filename: 'r.pdf', content: Buffer.from('%PDF-1'), contentType: 'application/pdf' }],
  }, 'HouseMaster <reports@example.com>', '', 'seed');
  assert.match(mime, /Subject: =\?UTF-8\?B\?/);
  assert.match(mime, /Content-Type: text\/plain/);
  assert.match(mime, /Content-Type: text\/html/);
  assert.match(mime, /filename="r\.pdf"/);
  assert.ok(mime.includes('\r\n--mixed_seed--'));
});

t('email status names what is missing, without a provider set', () => {
  const keep = { ...process.env };
  for (const k of ['EMAIL_PROVIDER', 'RESEND_API_KEY', 'SMTP_HOST', 'EMAIL_FROM']) delete process.env[k];
  assert.match(emailStatus({}).detail, /RESEND_API_KEY/);
  process.env.RESEND_API_KEY = 'x';
  assert.match(emailStatus({}).detail, /send from/);
  assert.equal(emailStatus({ from: 'HouseMaster <r@example.com>' }).configured, true);
  assert.equal(bareAddress('HouseMaster <r@example.com>'), 'r@example.com');
  process.env = keep;
});

for (const [name, fn] of tests) {
  if (!fn) { console.log(`\n${name}`); continue; }
  await fn();
  pass++;
  console.log('  ok  ' + name);
}
console.log(`\n${pass} checks passed\n`);
