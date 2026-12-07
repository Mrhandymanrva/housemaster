// ---------------------------------------------------------------------------
// The homeowner's side of a Home Health Check, at /r/<token>. No login.
//
// The token is 24 random characters, separate from the check's id, and is
// only ever handed to the homeowner it belongs to. The report and its PDF
// answer only once the report has actually been sent, so a walkthrough in
// progress can never leak through a link. Photos answer whenever the token is
// valid, because the desktop's and the phone's previews show them before the
// report goes out — and the token is not public until then.
//
// Plain HTML, no script, so it works in whatever browser an email opens.
// ---------------------------------------------------------------------------
import express, { Router } from 'express';
import { wrap } from '../lib/http.js';
import * as store from '../healthCheck/store.js';
import { buildReportModel } from '../healthCheck/reportModel.js';
import { renderReportHtml, renderNotice } from '../healthCheck/reportHtml.js';
import { buildPdf, sendReferral } from '../healthCheck/delivery.js';
import { homeownerLinkState } from '../../field/app/hhcBuckets.js';

const r = Router();
r.use(express.urlencoded({ extended: false, limit: '20kb' }));

const UPDATING = () => renderNotice(
  'Your report is being updated',
  'Your inspector is making a change to this report. You will get an email with the updated version shortly. Until then, the PDF attached to your email has the full report.',
  200);

const MISSING = () => renderNotice(
  'We couldn\'t find that report',
  'The link may be incomplete, or the report may not have been sent yet. The PDF attached to your email has the full report — or give us a call and we\'ll resend it.',
  404);

function page(res, { status = 200, html }) {
  res.status(status);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.send(html);
}

const FLASH = {
  ok: (name) => ({ title: 'Request sent', body: `Thanks — we've passed your request to ${name}. They'll be in touch to arrange your quote.` }),
  fail: () => ({ title: 'That didn\'t go through', body: 'Your request could not be sent just now. Please try again in a few minutes, or reply to the report email and we\'ll pass it on.' }),
  none: () => ({ title: 'Nothing was ticked', body: 'Tick at least one repair, then send the request again.' }),
  limit: () => ({ title: 'We already have your request', body: 'Someone will be in touch soon. If anything has changed, reply to the report email.' }),
};

r.get('/:token', wrap(async (req, res) => {
  const check = await store.getCheckByToken(req.params.token);
  const linkState = homeownerLinkState(check);
  if (linkState === 'updating') return page(res, UPDATING());
  if (linkState !== 'live') return page(res, MISSING());
  const settings = await store.getSettings();
  const model = buildReportModel(check, settings);
  const flashKey = String(req.query.quote || '');
  const flash = FLASH[flashKey]?.(model.handyman.name);
  // The "too many" and "nothing ticked" notes keep the form underneath, so they can try again.
  const retry = flashKey === 'none' || flashKey === 'fail';
  page(res, {
    html: renderReportHtml(model, {
      quote: {
        enabled: true,
        action: `${model.links.path}/quote`,
        flash: retry ? null : flash,
        note: retry ? flash : null,
      },
    }),
  });
}));

r.post('/:token/quote', wrap(async (req, res) => {
  const check = await store.getCheckByToken(req.params.token);
  if (!check || check.status !== 'sent') return page(res, MISSING());
  const back = (k) => res.redirect(303, `/r/${encodeURIComponent(req.params.token)}?quote=${k}#quote`);

  const raw = req.body?.finding;
  const findingIds = (Array.isArray(raw) ? raw : raw ? [raw] : []).map(String).slice(0, 50);
  if (!findingIds.length) return back('none');
  if ((check.quote_requests || []).length >= store.QUOTE_REQUEST_LIMIT) return back('limit');

  const phone = String(req.body?.phone || '').trim().slice(0, 40) || null;
  const message = String(req.body?.message || '').trim().slice(0, 1000) || null;
  const out = await sendReferral(check, { source: 'homeowner', findingIds, phone, message });
  back(out.ok ? 'ok' : (out.blockers.some((b) => /already have/.test(b)) ? 'limit' : 'fail'));
}));

r.get('/:token/report.pdf', wrap(async (req, res) => {
  const check = await store.getCheckByToken(req.params.token);
  if (!check || check.status !== 'sent') return page(res, MISSING());
  const { pdf, fileName } = await buildPdf(check, await store.getSettings());
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(pdf);
}));

r.get('/:token/photos/:photoId', wrap(async (req, res) => {
  const check = await store.getCheckByToken(req.params.token);
  const photo = check && await store.readPhoto(check.id, req.params.photoId);
  if (!photo) return res.status(404).end();
  if (photo.checksum && req.headers['if-none-match'] === `"${photo.checksum}"`) return res.status(304).end();
  res.setHeader('Content-Type', photo.mime_type || 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  if (photo.checksum) res.setHeader('ETag', `"${photo.checksum}"`);
  res.send(photo.bytes);
}));

export default r;
