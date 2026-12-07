/* Talk-to-text for the phone app's comment boxes.
 *
 * withDictation(textarea) wraps a textarea with a microphone button. Tap it,
 * talk, and what was said is added to the end of the box; tap again (or stop
 * talking) to finish. Each finished phrase is written with a real input
 * event, so whatever the screen already does when someone types (keeping a
 * draft, enabling a Save button) happens exactly the same way.
 *
 * Words still being worked out are shown under the box, never in it, so the
 * box only ever holds text the phone has settled on.
 *
 * Browsers without speech recognition get no button at all: the microphone
 * on the phone's own keyboard still works in every box, and a button that
 * can only fail would be worse than none.
 */

const engine = () => (typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : undefined);

export const canDictate = () => Boolean(engine());

// One microphone at a time, across every box on the screen.
let active = null;

const MIC = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/>
  <path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/><path d="M8 21h8"/></svg>`;

const PROBLEMS = {
  'not-allowed': 'The microphone is blocked for this app. Allow it in your phone\'s settings, or use the microphone on your keyboard.',
  'service-not-allowed': 'Talk-to-text is not available here. Use the microphone on your keyboard instead.',
  'audio-capture': 'No microphone was found.',
  network: 'Talk-to-text needs signal. Use the microphone on your keyboard instead.',
};

/** Add a phrase to what is already in the box: spaced, and capitalised at the start of a sentence. */
export function joinSpoken(current, phrase) {
  let said = String(phrase || '').trim();
  if (!said) return current;
  const before = String(current || '').replace(/\s+$/, '');
  if (!before || /[.!?]$/.test(before)) said = said.charAt(0).toUpperCase() + said.slice(1);
  return before ? `${before} ${said}` : said;
}

export function withDictation(textarea) {
  // If the box is already in a form, the wrapper takes its place there.
  const parent = textarea.parentNode;
  const next = textarea.nextSibling;
  const wrap = document.createElement('div');
  wrap.className = 'dictate';
  if (parent) parent.insertBefore(wrap, next);
  const Recognition = engine();
  if (!Recognition) {
    wrap.append(textarea);
    return wrap;
  }

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dictate-btn';
  btn.innerHTML = MIC;
  const status = document.createElement('div');
  status.className = 'dictate-status';
  status.setAttribute('aria-live', 'polite');
  // The button sits in the box's corner; the box and button share an inner
  // frame so the status line below cannot push the button out of place.
  const frame = document.createElement('div');
  frame.className = 'dictate-frame';
  frame.append(textarea, btn);
  wrap.classList.add('has-mic');
  wrap.append(frame, status);

  let rec = null;
  const label = (on) => {
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', on ? 'Stop talk-to-text' : 'Talk instead of typing');
  };
  label(false);

  const finish = (message) => {
    if (active === stop) active = null;
    rec = null;
    label(false);
    status.textContent = message || '';
    status.classList.toggle('problem', Boolean(message));
  };
  function stop() { if (rec) rec.stop(); }

  btn.onclick = () => {
    if (rec) { stop(); return; }
    if (active) active();                 // another box was listening
    const mine = new Recognition();
    rec = mine;
    rec.lang = navigator.language || 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    let problem = null;

    rec.onresult = (e) => {
      // A phrase can still arrive between tapping stop and the engine ending
      // (that one is kept), but nothing after it has ended.
      if (rec !== mine) return;
      // The screen was redrawn under us: the box is gone, so stop listening.
      if (!textarea.isConnected) { stop(); return; }
      let pending = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          textarea.value = joinSpoken(textarea.value, r[0].transcript);
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          pending += r[0].transcript;
        }
      }
      status.textContent = pending ? `${pending.trim()}…` : 'Listening…';
    };
    rec.onerror = (e) => {
      // 'no-speech' and 'aborted' are a pause or a tap, not a fault.
      if (e.error !== 'no-speech' && e.error !== 'aborted') {
        problem = PROBLEMS[e.error] || 'Talk-to-text stopped. Use the microphone on your keyboard instead.';
      }
    };
    rec.onend = () => finish(problem);

    try {
      rec.start();
    } catch {
      finish(PROBLEMS['service-not-allowed']);
      return;
    }
    active = stop;
    label(true);
    status.classList.remove('problem');
    status.textContent = 'Listening…';
  };

  return wrap;
}
