/**
 * The plain-English summary at the top of the report.
 *
 * A list of coloured rows tells a homeowner what was seen; a few paragraphs
 * tell them what it means. Deterministic on purpose — it is built on a phone
 * in a driveway and has to be instant and say the same thing every time.
 *
 * Voice: speak to the homeowner, do not alarm them past what the finding
 * warrants, and never imply work is booked. The inspector does not do the
 * repairs, so nothing here offers to — the referral says that, separately.
 */
import { isOpportunity, sortFindings } from '../../field/app/hhcBuckets.js';

/** "a, b and c" */
export function readableList(items) {
  const clean = items.filter(Boolean);
  if (clean.length <= 1) return clean[0] || '';
  if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
}

const lowerFirst = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const plural = (n, one, many) => (n === 1 ? one : many);

export function buildNarrative(check) {
  const findings = sortFindings(check.findings || []);
  const of = (bucket) => findings.filter((f) => f.bucket === bucket);
  const red = of('red');
  const purple = of('purple');
  const yellow = of('yellow');
  const green = of('green');
  const reviewed = findings.length;
  const opps = findings.filter((f) => isOpportunity(f.bucket)).length;
  const who = check.inspector_name ? `${check.inspector_name} ` : 'we ';
  const areas = plural(reviewed, 'one area', `${reviewed} areas`);
  const out = [];

  if (opps === 0) {
    out.push(`During your Home Health Check, ${who}reviewed ${areas} of your home inside and out. ` +
      'The good news is that nothing needs attention right now — everything we looked at is holding up well.');
  } else {
    out.push(`During your Home Health Check, ${who}reviewed ${areas} of your home inside and out. ` +
      `Most of it is in good shape. ${plural(opps, 'One thing', `${opps} things`)} stood out as worth your attention, ` +
      `and ${plural(opps, 'it is', 'they are')} described below with photos.`);
  }

  // Direct about the risk, without theatre — and no blanket reassurance that
  // could contradict what the inspector actually wrote about the item.
  if (red.length) {
    const labels = readableList(red.map((f) => lowerFirst(f.label)));
    out.push(`${plural(red.length, 'One item is', `${red.length} items are`)} flagged as a safety concern: ${labels}. ` +
      `${plural(red.length, 'This is the one', 'These are the ones')} to deal with first. ` +
      `${plural(red.length, 'It affects', 'They affect')} the safety of the people in the house, and we recommend ` +
      `having ${plural(red.length, 'it', 'them')} looked at by a qualified professional soon.`);
  }

  if (purple.length) {
    const labels = readableList(purple.map((f) => lowerFirst(f.label)));
    out.push(`${plural(purple.length, 'One item is', `${purple.length} items are`)} worth putting on your list for the ` +
      `near future: ${labels}. ${plural(purple.length, 'It is', 'They are')} not urgent, but small repairs like these ` +
      'are the ones that get expensive when they are left. There is no rush — this report is yours to plan from.');
  }

  const closing = [];
  if (yellow.length) {
    closing.push(`We also noted ${plural(yellow.length, 'one thing', `${yellow.length} things`)} to simply keep an eye on ` +
      'over the next six to twelve months — nothing to act on today.');
  }
  if (green.length) {
    closing.push(`And ${plural(green.length, 'one area was', `${green.length} areas were`)} in good shape with no work needed at all.`);
  }
  if (closing.length) out.push(closing.join(' '));

  return out;
}
