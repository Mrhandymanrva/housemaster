/**
 * Home Health Check persistence.
 *
 * Findings live in a jsonb column on the check, the way the walkthrough reads
 * them: one record, edited a tap at a time. Every change takes the row lock
 * first (SELECT … FOR UPDATE), so two taps that land together cannot each
 * write back a copy that is missing the other's finding.
 *
 * Photos are ordinary attachments (entity 'home_health_checks'), bytes in
 * attachment_blobs like every other photo in the app. A finding keeps only the
 * attachment id.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { q, tx } from '../lib/db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { parseDataUrl, storeImage, refToId } from '../attachments.js';
import { atLeast } from '../../field/app/roles.js';
import { isBucket, isOpportunity, isEmail } from '../../field/app/hhcBuckets.js';

export const ENTITY = 'home_health_checks';
const NOTE_MAX = 2000;
const PHOTOS_PER_FINDING = 6;

const clean = (v, max = 300) => {
  if (v == null) return null;
  const s = String(v).trim().slice(0, max);
  return s || null;
};

// ---------------------------------------------------------------- settings

export const SETTINGS_FIELDS = [
  'company_name', 'company_phone', 'public_url', 'email_from', 'email_reply_to',
  'handyman_enabled', 'handyman_name', 'handyman_email', 'handyman_phone',
];

export async function getSettings(c = { query: q }) {
  const { rows } = await c.query('SELECT * FROM hhc_settings WHERE id = 1');
  return rows[0] || { company_name: 'HouseMaster', handyman_name: 'Mr. Handyman', handyman_enabled: false };
}

export async function saveSettings(patch, userId) {
  const sets = [];
  const vals = [];
  for (const k of SETTINGS_FIELDS) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (k === 'handyman_enabled') v = Boolean(v);
    else v = clean(v, 300);
    if (k === 'company_name' && !v) throw bad('The company name cannot be blank — it heads every report.');
    if (k === 'handyman_name' && !v) v = 'Mr. Handyman';
    if (k === 'public_url' && v) {
      let u;
      try { u = new URL(v); } catch { throw bad('The report link address must be a full web address, like https://ops.example.com'); }
      if (!/^https?:$/.test(u.protocol)) throw bad('The report link address must start with https://');
      v = `${u.protocol}//${u.host}`;
    }
    if (k === 'handyman_email' && v && !isEmail(v)) throw bad(`"${v}" is not an email address.`);
    if (k === 'email_reply_to' && v && !isEmail(v)) throw bad(`"${v}" is not an email address.`);
    vals.push(v);
    sets.push(`${k} = $${vals.length}`);
  }
  if (!sets.length) return getSettings();
  vals.push(userId || null);
  const { rows } = await q(
    `UPDATE hhc_settings SET ${sets.join(', ')}, updated_by = $${vals.length} WHERE id = 1 RETURNING *`, vals);
  return rows[0];
}

// --------------------------------------------------------------- checklist

const ITEM_COLS = 'id, zone, section, customer_label, prompt, suggested_repair, safety_sensitive, sort, active';

export async function listChecklist({ includeInactive = false } = {}) {
  const { rows } = await q(
    `SELECT ${ITEM_COLS} FROM hhc_checklist_items
      ${includeInactive ? '' : 'WHERE active'}
      ORDER BY CASE zone WHEN 'interior' THEN 0 ELSE 1 END, sort, customer_label`);
  return rows;
}

function checkItem(input, partial = false) {
  const out = {};
  if (!partial || 'zone' in input) {
    if (!['interior', 'exterior'].includes(input.zone)) throw bad('Zone must be interior or exterior.');
    out.zone = input.zone;
  }
  for (const [k, max, required] of [['section', 80, true], ['customer_label', 120, true],
    ['prompt', 400, false], ['suggested_repair', 600, false]]) {
    if (partial && !(k in input)) continue;
    const v = clean(input[k], max);
    if (required && !v) {
      throw bad(k === 'section' ? 'Give the item a section, like "Kitchen & Baths".' : 'Give the item a name the homeowner will read.');
    }
    out[k] = k === 'prompt' ? (v || '') : v;
  }
  if (!partial || 'safety_sensitive' in input) out.safety_sensitive = Boolean(input.safety_sensitive);
  if ('active' in input) out.active = Boolean(input.active);
  if ('sort' in input && input.sort !== '' && input.sort != null) {
    const n = Number(input.sort);
    if (!Number.isFinite(n)) throw bad('Order must be a number.');
    out.sort = Math.round(n);
  }
  return out;
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'item';

export async function addChecklistItem(input) {
  const v = checkItem(input);
  if (v.sort == null) {
    const { rows } = await q('SELECT COALESCE(max(sort), 0) + 10 AS next FROM hhc_checklist_items WHERE zone = $1', [v.zone]);
    v.sort = rows[0].next;
  }
  const id = `${v.zone === 'interior' ? 'int' : 'ext'}_${slug(v.customer_label)}_${randomBytes(3).toString('hex')}`;
  const { rows } = await q(
    `INSERT INTO hhc_checklist_items (id, zone, section, customer_label, prompt, suggested_repair, safety_sensitive, sort)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${ITEM_COLS}`,
    [id, v.zone, v.section, v.customer_label, v.prompt, v.suggested_repair, v.safety_sensitive, v.sort]);
  return rows[0];
}

export async function updateChecklistItem(id, input) {
  const v = checkItem(input, true);
  const keys = Object.keys(v);
  if (!keys.length) throw bad('Nothing to change.');
  const { rows } = await q(
    `UPDATE hhc_checklist_items SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}
      WHERE id = $1 RETURNING ${ITEM_COLS}`, [id, ...keys.map((k) => v[k])]);
  if (!rows[0]) throw notFound('No such checklist item.');
  return rows[0];
}

// ------------------------------------------------------------------ checks

/** Field logins see their own checks; office and up see the branch's. */
export function canSee(user, check) {
  if (atLeast(user.role, 'office')) return true;
  return (user.employee_id && check.inspector_id === user.employee_id) || check.created_by === user.id;
}

export async function getCheck(id, user) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw notFound('No such Home Health Check.');
  const { rows } = await q('SELECT * FROM home_health_checks WHERE id = $1', [id]);
  const check = rows[0];
  if (!check) throw notFound('No such Home Health Check.');
  if (user && !canSee(user, check)) throw forbidden('This Home Health Check belongs to another inspector.');
  return check;
}

export async function getCheckByToken(token) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(token))) return null;
  const { rows } = await q('SELECT * FROM home_health_checks WHERE public_token = $1', [token]);
  return rows[0] || null;
}

export async function listChecks(user, { scope, status, limit = 100 } = {}) {
  const params = [];
  const where = [];
  if (!atLeast(user.role, 'office') || scope === 'me') {
    params.push(user.employee_id || null, user.id);
    where.push(`(inspector_id = $1 OR created_by = $2)`);
  }
  if (status) { params.push(status); where.push(`status = $${params.length}`); }
  params.push(Math.min(Number(limit) || 100, 500));
  const { rows } = await q(
    `SELECT id, status, order_number, customer_name, customer_email, property_address, inspector_name,
            findings, referral_consent_at, deliveries, quote_requests,
            started_at, completed_at, sent_at, created_at, updated_at
       FROM home_health_checks
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY created_at DESC LIMIT $${params.length}`, params);
  return rows;
}

/**
 * Start a walkthrough. Idempotent per ISN order: reopening the app, or tapping
 * the same job twice, lands on the same check instead of starting a second.
 */
export async function createCheck(user, input = {}) {
  return tx(async (c) => {
    let order = null;
    if (input.isn_order_id) {
      const { rows } = await c.query('SELECT * FROM isn_orders WHERE id = $1', [input.isn_order_id]);
      order = rows[0];
      if (!order) throw notFound('That ISN order is not here any more.');
      // One check per order. Take the order's lock so two phones cannot both create one.
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`hhc:${order.id}`]);
      const existing = await c.query(
        'SELECT * FROM home_health_checks WHERE isn_order_id = $1 ORDER BY created_at LIMIT 1', [order.id]);
      if (existing.rows[0]) return { check: existing.rows[0], resumed: true };
    }

    const address = clean(input.property_address, 300)
      || (order ? [order.property_address, order.property_city, order.property_state, order.property_zip].filter(Boolean).join(', ') : null);
    const name = clean(input.customer_name, 160) || order?.client_name || null;
    const email = clean(input.customer_email, 200) || order?.client_email || null;
    const phone = clean(input.customer_phone, 40) || order?.client_phone || null;
    if (!order && !name && !address) throw bad('Give the homeowner\'s name or the property address, or pick an ISN order.');

    const checklist = (await c.query(
      `SELECT ${ITEM_COLS} FROM hhc_checklist_items WHERE active
        ORDER BY CASE zone WHEN 'interior' THEN 0 ELSE 1 END, sort, customer_label`)).rows;
    if (!checklist.length) throw bad('The checklist is empty. An admin can add items under Settings → Health Check.');

    const { rows } = await c.query(
      `INSERT INTO home_health_checks
         (public_token, isn_order_id, order_number, customer_name, customer_email, customer_phone,
          property_address, inspector_id, inspector_name, created_by, checklist)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [randomBytes(18).toString('base64url'), order?.id || null, order?.order_number || null,
        name, email, phone, address, user.employee_id || null, user.name || null, user.id,
        JSON.stringify(checklist)]);
    return { check: rows[0], resumed: false };
  });
}

const MUTABLE = [
  'status', 'customer_name', 'customer_email', 'customer_phone', 'property_address',
  'findings', 'satisfaction', 'referral_consent_at', 'referral_consent_by', 'deliveries',
  'quote_requests', 'completed_at', 'presented_at', 'sent_at', 'walkthrough_seconds',
];
const JSON_COLS = new Set(['findings', 'satisfaction', 'deliveries', 'quote_requests']);

/**
 * Lock, change, write back. `apply` mutates the row in place and may be async
 * (photos are filed inside the same transaction). Only MUTABLE columns are
 * ever written.
 */
export async function mutateCheck(id, user, apply) {
  return tx(async (c) => {
    const { rows } = await c.query('SELECT * FROM home_health_checks WHERE id = $1 FOR UPDATE', [id]);
    const check = rows[0];
    if (!check) throw notFound('No such Home Health Check.');
    if (user && !canSee(user, check)) throw forbidden('This Home Health Check belongs to another inspector.');
    const before = JSON.stringify(MUTABLE.map((k) => check[k]));
    await apply(check, c);
    if (JSON.stringify(MUTABLE.map((k) => check[k])) === before) return check;
    const vals = MUTABLE.map((k) => (JSON_COLS.has(k) && check[k] != null ? JSON.stringify(check[k]) : check[k]));
    const out = await c.query(
      `UPDATE home_health_checks SET ${MUTABLE.map((k, i) => `${k} = $${i + 2}`).join(', ')}
        WHERE id = $1 RETURNING *`, [id, ...vals]);
    return out.rows[0];
  });
}

const notSent = (check) => {
  if (check.status === 'sent') throw bad('This report has already gone to the homeowner. Reopen it to make changes.');
};

/** Grade one checklist item. Upserts: changing Yellow to Purple is one finding, not two. */
export function recordFinding(id, user, { item_id, bucket, note }) {
  if (!isBucket(bucket)) throw bad('Pick one of the four buckets.');
  return mutateCheck(id, user, (check) => {
    notSent(check);
    const item = (check.checklist || []).find((i) => i.id === item_id);
    if (!item) throw bad('That item is not on this walkthrough\'s checklist.');
    const now = new Date().toISOString();
    const findings = check.findings || [];
    const existing = findings.find((f) => f.item_id === item_id);
    const text = note == null ? undefined : clean(note, NOTE_MAX);
    if (existing) {
      const wasOpportunity = isOpportunity(existing.bucket);
      existing.bucket = bucket;
      if (text !== undefined) existing.note = text;
      // Not a repair: nothing to refer. Newly a repair: referred by default.
      // Red to Purple and back: keep whatever the inspector chose.
      if (!isOpportunity(bucket)) existing.refer = false;
      else if (!wasOpportunity) existing.refer = true;
      existing.updated_at = now;
    } else {
      findings.push({
        id: randomUUID(),
        item_id,
        zone: item.zone,
        section: item.section,
        label: item.customer_label,
        suggested_repair: item.suggested_repair || null,
        bucket,
        note: text || null,
        refer: isOpportunity(bucket),
        photos: [],
        created_at: now,
        updated_at: now,
      });
    }
    check.findings = findings;
    if (check.status === 'completed') check.status = 'in_progress';
  });
}

export function removeFinding(id, user, findingId) {
  return mutateCheck(id, user, async (check, c) => {
    notSent(check);
    const gone = (check.findings || []).find((f) => f.id === findingId);
    if (!gone) throw notFound('No such finding.');
    check.findings = check.findings.filter((f) => f.id !== findingId);
    await dropUnusedPhotos(c, check, gone.photos || []);
  });
}

async function dropUnusedPhotos(c, check, photos) {
  const stillUsed = new Set((check.findings || []).flatMap((f) => (f.photos || []).map((p) => p.id)));
  for (const p of photos) {
    if (!stillUsed.has(p.id)) {
      await c.query('DELETE FROM attachments WHERE id = $1 AND entity = $2 AND entity_id = $3', [p.id, ENTITY, check.id]);
    }
  }
}

export function addPhoto(id, user, findingId, dataUrl) {
  const img = parseDataUrl(dataUrl);
  if (!img) throw bad('That is not a photo.');
  // The PDF can only draw JPEG and PNG, and the phone always sends JPEG.
  if (!['image/jpeg', 'image/png'].includes(img.mime)) throw bad('Photos must be JPEG or PNG.');
  return mutateCheck(id, user, async (check, c) => {
    notSent(check);
    const f = (check.findings || []).find((x) => x.id === findingId);
    if (!f) throw notFound('No such finding.');
    if ((f.photos || []).length >= PHOTOS_PER_FINDING) throw bad(`Up to ${PHOTOS_PER_FINDING} photos per finding.`);
    const ref = await storeImage(c, {
      ...img, entity: ENTITY, entityId: check.id, kind: 'Photo', name: f.item_id, uploadedBy: user.employee_id,
    });
    const photoId = refToId(ref);
    f.photos = f.photos || [];
    if (!f.photos.some((p) => p.id === photoId)) f.photos.push({ id: photoId, at: new Date().toISOString() });
    f.updated_at = new Date().toISOString();
    check.findings = [...check.findings];
  });
}

export function removePhoto(id, user, findingId, photoId) {
  return mutateCheck(id, user, async (check, c) => {
    notSent(check);
    const f = (check.findings || []).find((x) => x.id === findingId);
    if (!f) throw notFound('No such finding.');
    const gone = (f.photos || []).filter((p) => p.id === photoId);
    f.photos = (f.photos || []).filter((p) => p.id !== photoId);
    check.findings = [...check.findings];
    await dropUnusedPhotos(c, check, gone);
  });
}

/** Photo bytes, only if the photo really belongs to this check. */
export async function readPhoto(checkId, photoId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(photoId))) return null;
  const { rows } = await q(
    `SELECT a.mime_type, a.checksum, b.bytes FROM attachments a
       JOIN attachment_blobs b ON b.attachment_id = a.id
      WHERE a.id = $1 AND a.entity = $2 AND a.entity_id = $3`, [photoId, ENTITY, checkId]);
  return rows[0] || null;
}

export function updateCustomer(id, user, input) {
  return mutateCheck(id, user, (check) => {
    for (const [k, max] of [['customer_name', 160], ['customer_email', 200], ['customer_phone', 40], ['property_address', 300]]) {
      if (k in input) check[k] = clean(input[k], max);
    }
    if (check.customer_email && !isEmail(check.customer_email)) {
      throw bad(`"${check.customer_email}" is not an email address.`);
    }
  });
}

export function complete(id, user, { walkthrough_seconds } = {}) {
  return mutateCheck(id, user, (check) => {
    notSent(check);
    if (!check.findings?.length) throw bad('Grade at least one item before finishing.');
    check.status = 'completed';
    check.completed_at = check.completed_at || new Date().toISOString();
    const secs = Number(walkthrough_seconds);
    check.walkthrough_seconds = Number.isFinite(secs) && secs >= 0
      ? Math.round(secs)
      : Math.max(0, Math.round((Date.now() - new Date(check.started_at)) / 1000));
  });
}

/** Back to editing. A sent report can be reopened too, to fix and re-send it. */
export function reopen(id, user) {
  return mutateCheck(id, user, (check) => { check.status = 'in_progress'; });
}

/** First presentation wins: showing it twice is not presenting twice. */
export function markPresented(id, user) {
  return mutateCheck(id, user, (check) => { check.presented_at = check.presented_at || new Date().toISOString(); });
}

export function recordSatisfaction(id, user, { rating, comment }) {
  const r = Math.round(Number(rating));
  if (!(r >= 1 && r <= 5)) throw bad('Rating must be from 1 to 5.');
  return mutateCheck(id, user, (check) => {
    check.satisfaction = { rating: r, comment: clean(comment, 1000), at: new Date().toISOString() };
  });
}

/**
 * The referral choices: which repairs to send to Mr. Handyman, and whether
 * the homeowner said yes to being contacted. Consent is recorded with who
 * recorded it and when, and can be withdrawn.
 */
export function setReferral(id, user, { consent, refer }) {
  return mutateCheck(id, user, (check) => {
    if (consent !== undefined) {
      check.referral_consent_at = consent ? (check.referral_consent_at || new Date().toISOString()) : null;
      check.referral_consent_by = consent ? (check.referral_consent_by || user.id) : null;
    }
    if (refer && typeof refer === 'object') {
      for (const f of check.findings || []) {
        if (f.id in refer) f.refer = isOpportunity(f.bucket) && Boolean(refer[f.id]);
      }
      check.findings = [...check.findings];
    }
  });
}

export function addDeliveries(id, attempts, { markSent = false } = {}) {
  return mutateCheck(id, null, (check) => {
    const at = new Date().toISOString();
    check.deliveries = [...(check.deliveries || []),
      ...attempts.map((a) => ({ id: randomUUID(), at, ...a }))];
    if (markSent) {
      check.status = 'sent';
      check.sent_at = at;
    }
  });
}

export const QUOTE_REQUEST_LIMIT = 5;

export function addQuoteRequest(id, request) {
  return mutateCheck(id, null, (check) => {
    if ((check.quote_requests || []).length >= QUOTE_REQUEST_LIMIT) {
      throw bad('We already have your requests — someone will be in touch.');
    }
    check.quote_requests = [...(check.quote_requests || []), { id: randomUUID(), at: new Date().toISOString(), ...request }];
  });
}
