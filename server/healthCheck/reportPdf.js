/**
 * The emailed PDF.
 *
 * pdfkit rather than a headless browser: pure JS, no native build, nothing to
 * download on every Railway deploy, and it draws images fine. Laid out by hand
 * against the same report model the HTML uses, so the two stay in step.
 */
import PDFDocument from 'pdfkit';
import { ZONE_LABELS } from '../../field/app/hhcBuckets.js';
import { INK, MUTED, RULE, BRAND } from './reportHtml.js';

const M = 48;                 // page margin
const PHOTOS_PER_FINDING = 2; // beyond two the page turns into a contact sheet

const width = (doc) => doc.page.width - M * 2;
const ensureSpace = (doc, needed) => { if (doc.y + needed > doc.page.height - M) doc.addPage(); };

/**
 * pdfkit draws synchronously once it starts, so every photo is read first.
 * A photo that cannot be read is skipped — the report still has to go out.
 */
async function loadPhotos(model, readPhoto) {
  const out = new Map();
  for (const section of model.sections) {
    for (const f of section.findings) {
      const images = [];
      for (const p of (f.photos || []).slice(0, PHOTOS_PER_FINDING)) {
        try {
          const bytes = await readPhoto(p.id);
          if (bytes?.length) images.push(bytes);
        } catch { /* skipped */ }
      }
      out.set(f.id, images);
    }
  }
  return out;
}

function header(doc, model) {
  const w = width(doc);
  doc.save();
  doc.roundedRect(M, M, w, 92, 10).fill(BRAND);
  doc.fillColor('#FFFFFF').font('Helvetica').fontSize(9)
    .text(model.companyName.toUpperCase(), M + 22, M + 20, { characterSpacing: 1.4 });
  doc.font('Helvetica-Bold').fontSize(24).text('Home Health Check', M + 22, M + 38);
  doc.font('Helvetica').fontSize(10.5).text(model.tagline, M + 22, M + 70, { width: w - 44 });
  doc.restore();
  doc.y = M + 92 + 22;
}

function metaRow(doc, model) {
  const cells = [['Prepared for', model.customerName]];
  if (model.address) cells.push(['Property', model.address]);
  cells.push(['Completed', model.completedOn]);
  if (model.inspectorName) cells.push(['Inspector', model.inspectorName]);
  if (model.orderNumber) cells.push(['Order', model.orderNumber]);

  const w = width(doc);
  const cols = Math.min(3, cells.length);
  const cw = w / cols;
  const top = doc.y;
  cells.forEach(([label, value], i) => {
    const x = M + (i % cols) * cw;
    const y = top + Math.floor(i / cols) * 34;
    doc.fillColor(MUTED).font('Helvetica').fontSize(8)
      .text(label.toUpperCase(), x, y, { width: cw - 12, characterSpacing: 0.6 });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(10.5)
      .text(value, x, y + 12, { width: cw - 12, lineBreak: false, ellipsis: true });
  });
  doc.y = top + Math.ceil(cells.length / cols) * 34 + 8;
  doc.moveTo(M, doc.y).lineTo(M + w, doc.y).strokeColor(RULE).lineWidth(1).stroke();
  doc.y += 20;
}

function narrative(doc, model) {
  if (!model.narrative.length) return;
  const w = width(doc);
  const inner = w - 36;
  const heights = model.narrative.map((p) =>
    doc.font('Helvetica').fontSize(10).heightOfString(p, { width: inner, lineGap: 2 }) + 10);
  const h = heights.reduce((a, b) => a + b, 0) + 20;
  ensureSpace(doc, Math.min(h, 200));
  const top = doc.y;
  doc.roundedRect(M, top, w, h, 8).strokeColor(RULE).lineWidth(1).stroke();
  let y = top + 14;
  model.narrative.forEach((p, i) => {
    doc.fillColor(INK).font('Helvetica').fontSize(10).text(p, M + 18, y, { width: inner, lineGap: 2 });
    y += heights[i];
  });
  doc.y = top + h + 20;
}

function summary(doc, model) {
  if (!model.sections.length) return;
  const w = width(doc);
  const gap = 10;
  const bw = (w - gap * (model.sections.length - 1)) / model.sections.length;
  const top = doc.y;
  model.sections.forEach((s, i) => {
    const x = M + i * (bw + gap);
    doc.roundedRect(x, top, bw, 62, 8).strokeColor(RULE).lineWidth(1).stroke();
    doc.fillColor(s.color).font('Helvetica-Bold').fontSize(22)
      .text(String(s.findings.length), x, top + 12, { width: bw, align: 'center' });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8)
      .text(s.label, x + 4, top + 42, { width: bw - 8, align: 'center' });
  });
  doc.y = top + 62 + 20;
}

/** The handyman offer, said once, plainly. Only when there is something to fix. */
function handymanNote(doc, model) {
  if (!model.handyman.enabled || !model.opportunities) return;
  const w = width(doc);
  const body = `Want help with the repairs? ${model.handyman.name} can provide a free quote` +
    `${model.handyman.phone ? ` — call ${model.handyman.phone}` : ''}` +
    `${model.links.url ? `${model.handyman.phone ? ', or' : ' —'} use the request button on your online report: ${model.links.url}` : '.'}`;
  const h = doc.font('Helvetica').fontSize(10).heightOfString(body, { width: w - 36 }) + 28;
  ensureSpace(doc, h + 12);
  const top = doc.y;
  doc.roundedRect(M, top, w, h, 8).strokeColor(BRAND).lineWidth(1.25).stroke();
  doc.fillColor(INK).font('Helvetica').fontSize(10).text(body, M + 18, top + 14, { width: w - 36, lineGap: 1.5 });
  doc.y = top + h + 20;
}

function finding(doc, f, color, photos) {
  const w = width(doc);
  const inner = w - 28;
  const noteH = f.note ? doc.font('Helvetica').fontSize(10).heightOfString(f.note, { width: inner - 4 }) : 0;
  const photoH = photos.length ? 104 : 0;
  const h = 44 + noteH + photoH + 18;
  ensureSpace(doc, h + 10);   // never split a card across a page break

  const top = doc.y;
  doc.roundedRect(M, top, w, h, 6).strokeColor(RULE).lineWidth(1).stroke();
  doc.rect(M, top + 1, 3.5, h - 2).fill(color);

  const x = M + 16;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(11.5)
    .text(f.label, x, top + 12, { width: inner - 8, lineBreak: false, ellipsis: true });
  doc.fillColor(MUTED).font('Helvetica').fontSize(8)
    .text(`${ZONE_LABELS[f.zone] || ''}  ·  ${f.section}`, x, top + 28, { width: inner });

  let y = top + 42;
  if (f.note) {
    doc.fillColor(INK).font('Helvetica').fontSize(10).text(f.note, x, y, { width: inner - 4, lineGap: 1.5 });
    y += noteH + 8;
  }
  photos.forEach((bytes, i) => {
    const px = x + i * 138;
    try {
      doc.image(bytes, px, y, { fit: [128, 92], align: 'center', valign: 'center' });
      doc.roundedRect(px, y, 128, 92, 4).strokeColor(RULE).lineWidth(0.75).stroke();
    } catch { /* pdfkit takes JPEG and PNG only — skip anything else */ }
  });
  doc.y = top + h + 10;
}

/**
 * "What happens next" and the coverage note as one keep-together block, so a
 * full last page never pushes one grey sentence onto a page of its own.
 */
function closing(doc, model) {
  const w = width(doc);
  const sw = w - 20;
  const coverage = `We reviewed ${model.itemsReviewed} of ${model.itemsOnChecklist} checklist points during this visit. ` +
    'Items not listed above were not reviewed. A Home Health Check is a visual walkthrough, not a home inspection report.';
  const stepH = model.nextSteps.map((s) => doc.font('Helvetica').fontSize(10).heightOfString(s, { width: sw, lineGap: 2 }) + 6);
  const covH = doc.font('Helvetica').fontSize(8).heightOfString(coverage, { width: w }) + 10;
  const block = 22 + stepH.reduce((a, b) => a + b, 0) + covH;
  const usable = doc.page.height - M * 2;
  if (block <= usable) ensureSpace(doc, block);

  doc.fillColor(INK).font('Helvetica-Bold').fontSize(14).text('What happens next', M, doc.y);
  doc.y += 6;
  model.nextSteps.forEach((s, i) => {
    if (block > usable) ensureSpace(doc, stepH[i]);
    const y = doc.y;
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(10).text('•', M + 2, y);
    doc.fillColor(INK).font('Helvetica').fontSize(10).text(s, M + 16, y, { width: sw, lineGap: 2 });
    doc.y += 6;
  });
  doc.y += 10;
  doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(coverage, M, doc.y, { width: w });
}

function footers(doc, model) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const y = doc.page.height - M + 12;
    // Text below the bottom margin makes pdfkit add a page. Drop the margin
    // while the footer is written so it stays on the page it belongs to.
    const keep = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
      .text(`${model.companyName}  ·  Home Health Check for ${model.customerName}  ·  ${model.completedOn}`,
        M, y, { width: width(doc) - 60, lineBreak: false, ellipsis: true });
    doc.text(`${i + 1} / ${range.count}`, doc.page.width - M - 60, y, { width: 60, align: 'right', lineBreak: false });
    doc.page.margins.bottom = keep;
  }
}

/** Render the report to a PDF buffer. `readPhoto(id)` returns the bytes of one photo. */
export async function renderReportPdf(model, readPhoto = async () => null) {
  const photos = await loadPhotos(model, readPhoto);
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'LETTER',
        margin: M,
        bufferPages: true,   // page numbers need the total
        info: { Title: `Home Health Check — ${model.customerName}`, Author: model.companyName },
      });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      header(doc, model);
      metaRow(doc, model);
      narrative(doc, model);
      summary(doc, model);
      handymanNote(doc, model);

      for (const s of model.sections) {
        ensureSpace(doc, 74);
        const y = doc.y;
        doc.circle(M + 5, y + 7, 5).fill(s.color);
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(14).text(`${s.label}  (${s.findings.length})`, M + 18, y);
        doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(s.guidance, M + 18, doc.y + 2);
        doc.y += 12;
        for (const f of s.findings) finding(doc, f, s.color, photos.get(f.id) || []);
        doc.y += 8;
      }

      closing(doc, model);
      footers(doc, model);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

export function reportFileName(model) {
  const name = model.customerName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Homeowner';
  const stamp = model.completedOn.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `Home-Health-Check-${name}-${stamp}.pdf`;
}
