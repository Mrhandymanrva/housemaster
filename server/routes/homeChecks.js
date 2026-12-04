// ---------------------------------------------------------------------------
// Home Health Check — the inspector's walkthrough, and the office's view of it.
//
// Field logins work on their own checks; office and up see the branch's.
// Settings and the checklist are read by office, changed by admin.
// The homeowner's side — the report link and the quote request — is in
// homeCheckPublic.js and needs no login.
// ---------------------------------------------------------------------------
import { Router } from 'express';
import { q } from '../lib/db.js';
import { wrap, bad } from '../lib/http.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { atLeast } from '../../field/app/roles.js';
import { OFFICE_ZONE } from '../lib/zone.js';
import * as store from '../healthCheck/store.js';
import { deliveryStatus, sendReport, sendReferral, buildPdf } from '../healthCheck/delivery.js';
import { buildReportModel, reportLinks } from '../healthCheck/reportModel.js';
import { renderReportHtml } from '../healthCheck/reportHtml.js';
import { emailStatus } from '../lib/email.js';
import { senderOf } from '../healthCheck/delivery.js';

const r = Router();

async function audit(req, id, action, diff) {
  await q(`INSERT INTO audit_log (user_id, entity, entity_id, action, diff) VALUES ($1,$2,$3,$4,$5)`,
    [req.user?.id || null, store.ENTITY, id, action, diff ? JSON.stringify(diff) : null]);
}

/** A check as the phone and desktop want it: the row, its links and what blocks sending. */
async function present(check, settings) {
  const s = settings || await store.getSettings();
  const links = reportLinks(check, s);
  return {
    check,
    links: { path: links.path, url: links.url, pdfPath: links.pdfPath, photoBase: `${links.path}/photos/` },
    ...deliveryStatus(check, s),
    handyman: { enabled: Boolean(s.handyman_enabled), name: s.handyman_name || 'Mr. Handyman' },
  };
}

// ------------------------------------------------------------- settings

/** What the walkthrough screens need before any check is open. */
r.get('/config', requireAuth, wrap(async (_req, res) => {
  const s = await store.getSettings();
  res.json({
    company_name: s.company_name,
    handyman: { enabled: Boolean(s.handyman_enabled), name: s.handyman_name || 'Mr. Handyman' },
    email: emailStatus(senderOf(s)),
  });
}));

r.get('/admin/settings', requireAuth, requireRole('office'), wrap(async (_req, res) => {
  const s = await store.getSettings();
  res.json({ settings: s, email: emailStatus(senderOf(s)) });
}));

r.put('/admin/settings', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  const s = await store.saveSettings(req.body || {}, req.user.id);
  await q(`INSERT INTO audit_log (user_id, entity, entity_id, action, diff) VALUES ($1,'hhc_settings',NULL,'update',$2)`,
    [req.user.id, JSON.stringify(req.body || {})]);
  res.json({ settings: s, email: emailStatus(senderOf(s)) });
}));

r.get('/admin/checklist', requireAuth, requireRole('office'), wrap(async (_req, res) => {
  res.json({ items: await store.listChecklist({ includeInactive: true }) });
}));

r.post('/admin/checklist', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  res.status(201).json({ item: await store.addChecklistItem(req.body || {}) });
}));

r.patch('/admin/checklist/:itemId', requireAuth, requireRole('admin'), wrap(async (req, res) => {
  res.json({ item: await store.updateChecklistItem(req.params.itemId, req.body || {}) });
}));

// ------------------------------------------------------------- starting

/**
 * The jobs a check can start from: this inspector's ISN orders from the past
 * week through tomorrow, newest first, each marked if a check already exists.
 */
r.get('/orders', requireAuth, wrap(async (req, res) => {
  const all = atLeast(req.user.role, 'admin') && req.query.scope === 'all';
  if (!all && !req.user.employee_id) return res.json({ orders: [] });
  const { rows } = await q(
    `SELECT o.id, o.order_number, o.scheduled_start, o.property_address, o.property_city,
            o.client_name, o.client_email, o.client_phone,
            h.id AS check_id, h.status AS check_status
       FROM isn_orders o
       LEFT JOIN LATERAL (SELECT id, status FROM home_health_checks
                           WHERE isn_order_id = o.id ORDER BY created_at LIMIT 1) h ON true
      WHERE ($1::uuid IS NULL OR $1 = ANY(o.crew_employee_ids) OR o.employee_id = $1)
        AND o.scheduled_start >= (date_trunc('day', now() AT TIME ZONE $2) - interval '7 days') AT TIME ZONE $2
        AND o.scheduled_start <  (date_trunc('day', now() AT TIME ZONE $2) + interval '2 days') AT TIME ZONE $2
      ORDER BY o.scheduled_start DESC
      LIMIT 60`,
    [all ? null : req.user.employee_id, OFFICE_ZONE]);
  res.json({ orders: rows });
}));

r.get('/', requireAuth, wrap(async (req, res) => {
  res.json({ checks: await store.listChecks(req.user, req.query) });
}));

r.post('/', requireAuth, wrap(async (req, res) => {
  const { check, resumed } = await store.createCheck(req.user, req.body || {});
  if (!resumed) await audit(req, check.id, 'create', { isn_order_id: check.isn_order_id });
  res.status(resumed ? 200 : 201).json({ ...(await present(check)), resumed });
}));

// ------------------------------------------------------------- one check

r.get('/:id', requireAuth, wrap(async (req, res) => {
  res.json(await present(await store.getCheck(req.params.id, req.user)));
}));

r.patch('/:id/customer', requireAuth, wrap(async (req, res) => {
  res.json(await present(await store.updateCustomer(req.params.id, req.user, req.body || {})));
}));

r.put('/:id/findings', requireAuth, wrap(async (req, res) => {
  res.json(await present(await store.recordFinding(req.params.id, req.user, req.body || {})));
}));

r.delete('/:id/findings/:findingId', requireAuth, wrap(async (req, res) => {
  res.json(await present(await store.removeFinding(req.params.id, req.user, req.params.findingId)));
}));

r.post('/:id/findings/:findingId/photos', requireAuth, wrap(async (req, res) => {
  const check = await store.addPhoto(req.params.id, req.user, req.params.findingId, req.body?.data_url);
  res.status(201).json(await present(check));
}));

r.delete('/:id/findings/:findingId/photos/:photoId', requireAuth, wrap(async (req, res) => {
  res.json(await present(await store.removePhoto(req.params.id, req.user, req.params.findingId, req.params.photoId)));
}));

r.post('/:id/complete', requireAuth, wrap(async (req, res) => {
  res.json(await present(await store.complete(req.params.id, req.user, req.body || {})));
}));

r.post('/:id/reopen', requireAuth, wrap(async (req, res) => {
  const check = await store.reopen(req.params.id, req.user);
  await audit(req, check.id, 'update', { reopened: true });
  res.json(await present(check));
}));

r.post('/:id/presented', requireAuth, wrap(async (req, res) => {
  res.json(await present(await store.markPresented(req.params.id, req.user)));
}));

r.post('/:id/satisfaction', requireAuth, wrap(async (req, res) => {
  res.json(await present(await store.recordSatisfaction(req.params.id, req.user, req.body || {})));
}));

r.patch('/:id/referral', requireAuth, wrap(async (req, res) => {
  const check = await store.setReferral(req.params.id, req.user, req.body || {});
  if ('consent' in (req.body || {})) await audit(req, check.id, 'update', { referral_consent: Boolean(req.body.consent) });
  res.json(await present(check));
}));

/**
 * Email the report. An address typed on the review screen is saved on the
 * check first, so the record says where it actually went.
 */
r.post('/:id/send', requireAuth, wrap(async (req, res) => {
  let check = await store.getCheck(req.params.id, req.user);
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  if (email && email !== check.customer_email) {
    check = await store.updateCustomer(check.id, req.user, { customer_email: email });
  }
  if (check.status === 'in_progress' && check.findings?.length) {
    check = await store.complete(check.id, req.user, {});
  }
  const out = await sendReport(check, { force: Boolean(req.body?.force) });
  await audit(req, check.id, 'update', { report_sent: out.ok, to: check.customer_email });
  res.json({ ok: out.ok, blockers: out.blockers, ...(await present(out.check)) });
}));

r.post('/:id/referral/send', requireAuth, wrap(async (req, res) => {
  const check = await store.getCheck(req.params.id, req.user);
  const out = await sendReferral(check, { source: 'inspector' });
  await audit(req, check.id, 'update', { referral_sent: out.ok });
  res.json({ ok: out.ok, blockers: out.blockers, ...(await present(out.check)) });
}));

/** The report as the homeowner will see it, for the desktop and the phone's preview. */
r.get('/:id/report', requireAuth, wrap(async (req, res) => {
  const check = await store.getCheck(req.params.id, req.user);
  const settings = await store.getSettings();
  res.json({ html: renderReportHtml(buildReportModel(check, settings)) });
}));

r.get('/:id/report.pdf', requireAuth, wrap(async (req, res) => {
  const check = await store.getCheck(req.params.id, req.user);
  if (!check.findings?.length) throw bad('There is nothing on this report yet.');
  const { pdf, fileName } = await buildPdf(check, await store.getSettings());
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
}));

export default r;
