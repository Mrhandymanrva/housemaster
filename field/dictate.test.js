/** Run with: node field/dictate.test.js
 *
 * How spoken phrases are added to a comment box. The microphone itself needs a
 * browser; this is the part that decides what ends up in the box.
 */
import assert from 'node:assert/strict';
import { joinSpoken, canDictate } from './app/dictate.js';

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log(`  ok  ${name}`); };

t('the first phrase in an empty box starts with a capital', () => {
  assert.equal(joinSpoken('', 'caulk at the tub is cracked'), 'Caulk at the tub is cracked');
});
t('a phrase after a finished sentence starts with a capital', () => {
  assert.equal(joinSpoken('Caulk is cracked.', 'needs redoing'), 'Caulk is cracked. Needs redoing');
});
t('a phrase mid-sentence carries on in lower case, one space between', () => {
  assert.equal(joinSpoken('Caulk is cracked', 'on the wet wall'), 'Caulk is cracked on the wet wall');
});
t('trailing spaces and newlines in the box do not double up', () => {
  assert.equal(joinSpoken('Rung is bent.  \n', 'taped it off'), 'Rung is bent. Taped it off');
});
t('the phrase is trimmed, and nothing said changes nothing', () => {
  assert.equal(joinSpoken('Door rubs', '  at the head '), 'Door rubs at the head');
  assert.equal(joinSpoken('Door rubs', '   '), 'Door rubs');
  assert.equal(joinSpoken('Door rubs', undefined), 'Door rubs');
});
t('what the inspector typed themselves is kept exactly', () => {
  assert.equal(joinSpoken('GFCI @ kitchen — tripped', 'reset it'), 'GFCI @ kitchen — tripped reset it');
});
t('with no browser speech engine there is no microphone to offer', () => {
  assert.equal(canDictate(), false);
});

console.log(`\n${pass} checks passed`);
