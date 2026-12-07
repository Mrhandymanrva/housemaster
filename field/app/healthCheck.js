/* Home Health Check — the inspector's walkthrough on the phone.
 *
 * Start from an ISN order (or type the homeowner in), walk the checklist
 * putting each item in one of four buckets with a note and photos, show the
 * homeowner, then email the report. Repairs the homeowner wants help with go
 * to Mr. Handyman once they say yes.
 *
 * Unlike the forms on the home screen this needs signal: every tap saves to
 * the server straight away, so a phone that locks or dies mid-walk loses
 * nothing, and reopening the order lands back on the same walkthrough.
 *
 * Kept in its own file so app.js does not grow a second mode. app.js hands
 * over the few things it shares (api, el, esc, shrink, render, state) and
 * asks for a home-screen tile and a screen.
 */
import {
  BUCKETS, BUCKET_ORDER, ZONE_ORDER, ZONE_LABELS, STATUS_LABELS,
  sortFindings, isOpportunity, countByBucket, isEmail, lastReportDelivery,
} from './hhcBuckets.js';
import { withDictation } from './dictate.js';

export function createHealthCheck({ api, el, esc, shrink, render, state }) {
  const hc = {
    orders: null, mine: null, data: null,
    zone: 'interior', sheet: null, note: '', presenting: false,
    email: null, manual: null, rating: null, comment: '',
    busy: false, err: null, flash: null,
  };

  const check = () => hc.data?.check;

  async function run(fn, { quiet = false } = {}) {
    if (hc.busy) return;
    hc.busy = true; hc.err = null;
    if (!quiet) render();
    try { await fn(); } catch (e) { hc.err = e.message; }
    hc.busy = false;
    render();
  }

  const save = (path, method, body) => run(async () => {
    hc.data = await api(`/home-checks/${check().id}${path}`, { method, body });
  });

  // ------------------------------------------------------------ navigation

  function start() {
    state.route = { name: 'hhc' };
    Object.assign(hc, { data: null, err: null, flash: null, manual: null, presenting: false, sheet: null, sentFind: '', sentAll: false });
    render();
    Promise.allSettled([api('/home-checks/orders'), api('/home-checks?scope=me&limit=100')]).then(([o, m]) => {
      hc.orders = o.status === 'fulfilled' ? o.value.orders : [];
      hc.mine = m.status === 'fulfilled' ? m.value.checks : [];
      if (o.status === 'rejected') hc.err = o.reason.message;
      render();
    });
  }

  function open(id) {
    state.route = { name: 'hhc', id };
    Object.assign(hc, { data: null, err: null, flash: null, sheet: null, presenting: false, email: null, rating: null, comment: '', reopenArmed: false });
    render();
    api(`/home-checks/${id}`).then((d) => { hc.data = d; render(); })
      .catch((e) => { hc.err = e.message; render(); });
  }

  const home = () => { state.route = { name: 'home' }; render(); };

  // ----------------------------------------------------------------- bits

  const top = (title, onBack, extra = '') => {
    const t = el(`<div class="top"><button class="back" id="hb">‹ Back</button><h1>${esc(title)}</h1>${extra}</div>`);
    t.querySelector('#hb').onclick = onBack;
    return t;
  };

  const chip = (bucket) => {
    const b = BUCKETS[bucket];
    return `<span class="hhc-chip" style="background:${b.color};color:${b.onColor}">${esc(b.label)}</span>`;
  };

  const notes = (body) => {
    if (hc.err) body.append(el(`<div class="banner">${esc(hc.err)}</div>`));
    if (hc.flash) body.append(el(`<div class="ok">${esc(hc.flash)}</div>`));
  };

  const photoSrc = (p) => `${hc.data.links.photoBase}${encodeURIComponent(p.id)}`;

  const clock = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const elapsed = () => Math.max(0, Math.round((Date.now() - new Date(check().started_at)) / 1000));

  // The walk header ticks without re-rendering, so a note being typed keeps its cursor.
  setInterval(() => {
    const n = document.getElementById('hhc-clock');
    if (n && check()) n.textContent = clock(elapsed());
  }, 1000);

  // ------------------------------------------------------------ home tile

  function homeTile() {
    const tile = el(`
      <button class="wide-tile hhc-tile">
        <div class="what">
          <div class="name">Home Health Check</div>
          <div class="chips"><span class="chip ok">Walk the house · send the report</span></div>
        </div>
        <div class="chev">›</div>
      </button>`);
    tile.onclick = start;
    return tile;
  }

  // ---------------------------------------------------------------- start

  function startScreen() {
    const wrap = el('<div></div>');
    wrap.append(top('Home Health Check', home));
    if (!state.online) wrap.append(el('<div class="offline-bar">No signal — a Home Health Check needs it to save</div>'));
    const body = el('<div class="wrap"></div>');
    notes(body);

    const going = (hc.mine || []).filter((c) => c.status !== 'sent').slice(0, 5);
    if (going.length) {
      body.append(el('<div class="section-label">Pick up where you left off</div>'));
      for (const c of going) {
        const n = (c.findings || []).length;
        const t = el(`
          <button class="wide-tile">
            <div class="what">
              <div class="name">${esc(c.customer_name || c.property_address || 'Homeowner')}</div>
              <div class="muted">${esc(STATUS_LABELS[c.status])}${n ? ` · ${n} noted` : ''}</div>
            </div>
            <div class="chev">›</div>
          </button>`);
        t.onclick = () => open(c.id);
        body.append(t);
      }
    }

    body.append(el('<div class="section-label">Which job are you at?</div>'));
    if (!hc.orders) {
      body.append(el('<div class="empty">Loading your jobs…</div>'));
    } else if (!hc.orders.length) {
      body.append(el('<div class="note">No ISN jobs on your calendar from the last week. Type the homeowner in below.</div>'));
    }
    for (const o of hc.orders || []) {
      const when = o.scheduled_start
        ? new Date(o.scheduled_start).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
        : '';
      const t = el(`
        <button class="wide-tile">
          <div class="what">
            <div class="name">${esc(o.client_name || 'Client not named')}</div>
            <div class="muted">${esc([o.property_address, o.property_city].filter(Boolean).join(', ') || 'No address')}</div>
            <div class="chips">
              ${when ? `<span class="chip">${esc(when)}</span>` : ''}
              ${o.order_number ? `<span class="chip">#${esc(o.order_number)}</span>` : ''}
              ${o.check_id ? `<span class="chip ok">${esc(STATUS_LABELS[o.check_status] || 'Started')}</span>` : ''}
              ${!o.check_id && !o.client_email ? '<span class="chip warn">No email on the order</span>' : ''}
            </div>
          </div>
          <div class="chev">›</div>
        </button>`);
      t.disabled = hc.busy;
      t.onclick = () => (o.check_id ? open(o.check_id) : run(async () => {
        const d = await api('/home-checks', { method: 'POST', body: { isn_order_id: o.id } });
        hc.data = d;
        state.route = { name: 'hhc', id: d.check.id };
      }));
      body.append(t);
    }

    // No order — a walkthrough booked some other way still has to be possible.
    if (!hc.manual) {
      const b = el('<button class="btn" style="margin-top:14px">No ISN job — type the homeowner in</button>');
      b.onclick = () => { hc.manual = { customer_name: '', property_address: '', customer_email: '', customer_phone: '' }; render(); };
      body.append(b);
    } else {
      const form = el('<div style="margin-top:14px"></div>');
      for (const [k, label, type] of [
        ['customer_name', 'Homeowner', 'text'], ['property_address', 'Property address', 'text'],
        ['customer_email', 'Email (for the report)', 'email'], ['customer_phone', 'Phone', 'tel']]) {
        const f = el(`<div class="field"><label>${label}</label><input type="${type}" value="${esc(hc.manual[k])}" /></div>`);
        f.querySelector('input').oninput = (e) => { hc.manual[k] = e.target.value; };
        form.append(f);
      }
      const go = el(`<button class="btn primary">${hc.busy ? 'Starting…' : 'Start the walkthrough'}</button>`);
      go.disabled = hc.busy;
      go.onclick = () => run(async () => {
        const d = await api('/home-checks', { method: 'POST', body: hc.manual });
        hc.data = d; hc.manual = null;
        state.route = { name: 'hhc', id: d.check.id };
      });
      form.append(go);
      body.append(form);
    }

    sentReports(body);

    wrap.append(body);
    return wrap;
  }

  const shortDate = (v) => (v ? new Date(v).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '');

  /**
   * Reports already sent: find one to send again, or reopen to fix. Newest
   * first; ten show, the rest behind a button, and a search box once there
   * are enough to need one.
   */
  function sentReports(body) {
    const sent = (hc.mine || []).filter((c) => c.status === 'sent')
      .sort((a, b) => String(b.sent_at || '').localeCompare(String(a.sent_at || '')));
    if (!sent.length) return;
    body.append(el(`<div class="section-label">Sent reports <span class="muted">${sent.length}</span></div>`));

    const list = el('<div></div>');
    const draw = () => {
      const q = (hc.sentFind || '').trim().toLowerCase();
      const hits = q
        ? sent.filter((c) => [c.customer_name, c.property_address, c.customer_email, c.order_number]
          .some((v) => String(v || '').toLowerCase().includes(q)))
        : sent;
      const shown = hc.sentAll || q ? hits : hits.slice(0, 10);
      list.replaceChildren();
      if (!hits.length) list.append(el('<div class="muted" style="padding:8px 2px">No sent report matches that.</div>'));
      for (const c of shown) {
        const repairs = (c.findings || []).filter((f) => isOpportunity(f.bucket)).length;
        const last = lastReportDelivery(c);
        const asked = (c.quote_requests || []).length;
        const t = el(`
          <button class="wide-tile">
            <div class="what">
              <div class="name">${esc(c.customer_name || c.property_address || 'Homeowner')}</div>
              <div class="muted">${esc([c.property_address, c.sent_at && `Sent ${shortDate(c.sent_at)}`].filter(Boolean).join(' · '))}</div>
              <div class="chips">
                ${last?.status === 'failed' ? '<span class="chip bad">Email failed</span>' : ''}
                ${repairs ? `<span class="chip">${repairs} repair${repairs === 1 ? '' : 's'}</span>` : '<span class="chip">No repairs</span>'}
                ${asked ? '<span class="chip ok">Asked for a quote</span>' : ''}
              </div>
            </div>
            <div class="chev">›</div>
          </button>`);
        t.onclick = () => open(c.id);
        list.append(t);
      }
      if (!q && !hc.sentAll && hits.length > shown.length) {
        const more = el(`<button class="btn" style="margin-top:8px">Show all ${hits.length}</button>`);
        more.onclick = () => { hc.sentAll = true; draw(); };
        list.append(more);
      }
    };

    if (sent.length > 10) {
      const find = el('<div class="field" style="margin-bottom:8px"><input type="search" placeholder="Find by name, address or order #" /></div>');
      const input = find.querySelector('input');
      input.value = hc.sentFind || '';
      // Redraw only the list, so the box keeps focus while typing.
      input.oninput = (e) => { hc.sentFind = e.target.value; draw(); };
      body.append(find);
    }
    draw();
    body.append(list);
  }

  // ----------------------------------------------------------------- walk

  function walkScreen() {
    const c = check();
    const byItem = new Map((c.findings || []).map((f) => [f.item_id, f]));
    const wrap = el('<div></div>');
    wrap.append(top(c.customer_name || 'Walkthrough', start,
      `<span class="hhc-clock">${byItem.size}/${c.checklist.length} · ${c.sent_at ? '<b>Editing</b>' : `<b id="hhc-clock">${clock(elapsed())}</b>`}</span>`));
    if (!state.online) wrap.append(el('<div class="offline-bar">No signal — taps will not save until it comes back</div>'));

    const tabs = el('<div class="hhc-tabs"></div>');
    for (const z of ZONE_ORDER) {
      const n = c.checklist.filter((i) => i.zone === z).length;
      const done = c.checklist.filter((i) => i.zone === z && byItem.has(i.id)).length;
      const b = el(`<button class="${hc.zone === z ? 'on' : ''}">${esc(ZONE_LABELS[z])} <small>${done}/${n}</small></button>`);
      b.onclick = () => { hc.zone = z; render(); window.scrollTo(0, 0); };
      tabs.append(b);
    }
    wrap.append(tabs);

    const body = el('<div class="wrap"></div>');
    notes(body);

    const sections = new Map();
    for (const item of c.checklist.filter((i) => i.zone === hc.zone)) {
      if (!sections.has(item.section)) sections.set(item.section, []);
      sections.get(item.section).push(item);
    }
    for (const [section, items] of sections) {
      body.append(el(`<div class="section-label">${esc(section)}</div>`));
      for (const item of items) {
        const f = byItem.get(item.id);
        const row = el(`
          <button class="wide-tile hhc-item" style="${f ? `border-left-color:${BUCKETS[f.bucket].color}` : ''}">
            <div class="what">
              <div class="name">${esc(item.customer_label)}${item.safety_sensitive ? ' <span class="hhc-safety">Safety</span>' : ''}</div>
              ${f
                ? `<div class="chips">${chip(f.bucket)}${f.photos?.length ? `<span class="chip">${f.photos.length} photo${f.photos.length > 1 ? 's' : ''}</span>` : ''}</div>`
                : `<div class="muted">${esc(item.prompt)}</div>`}
            </div>
            <div class="chev">${f ? '✓' : '›'}</div>
          </button>`);
        row.onclick = () => { hc.sheet = item.id; hc.note = f?.note || ''; hc.err = null; render(); };
        body.append(row);
      }
    }

    const foot = el('<div class="foot"></div>');
    const done = el(`<button class="btn primary">${hc.busy ? 'Saving…' : `Finish walkthrough (${byItem.size} noted)`}</button>`);
    done.disabled = hc.busy || !byItem.size;
    done.onclick = () => save('/complete', 'POST', { walkthrough_seconds: elapsed() });
    foot.append(done);
    if (!byItem.size) foot.append(el('<div class="muted" style="text-align:center;margin-top:8px">Grade at least one item to finish.</div>'));
    body.append(foot);
    wrap.append(body);

    if (hc.sheet) {
      const item = c.checklist.find((i) => i.id === hc.sheet);
      if (item) wrap.append(sheet(item, byItem.get(item.id)));
    }
    return wrap;
  }

  /** Grading one item: four full-width targets, a note, photos. */
  function sheet(item, f) {
    const shade = el('<div class="hhc-sheet"></div>');
    const close = () => { hc.sheet = null; render(); };
    const panel = el(`
      <div class="hhc-panel">
        <div class="hhc-panel-head">
          <div><h2>${esc(item.customer_label)}</h2><p>${esc(item.prompt)}</p></div>
          <button class="back" id="hx">Close</button>
        </div>
      </div>`);
    shade.onclick = (e) => { if (e.target === shade) close(); };
    panel.querySelector('#hx').onclick = close;
    if (hc.err) panel.append(el(`<div class="banner">${esc(hc.err)}</div>`));
    if (item.safety_sensitive) {
      panel.append(el('<div class="note">Safety item — if anything here is questionable, mark it Urgent.</div>'));
    }

    const grade = (bucket) => run(async () => {
      hc.data = await api(`/home-checks/${check().id}/findings`, {
        method: 'PUT', body: { item_id: item.id, bucket, note: hc.note },
      });
      // The first grade keeps the sheet open so a photo can go straight on it.
      if (f) hc.sheet = null;
    }, { quiet: true });

    for (const key of BUCKET_ORDER) {
      const b = BUCKETS[key];
      const on = f?.bucket === key;
      const btn = el(`
        <button class="hhc-bucket ${on ? 'on' : ''}">
          <span class="dot" style="background:${b.color};color:${b.onColor}">${on ? '✓' : ''}</span>
          <span><b>${esc(b.label)}</b><small>${esc(b.guidance)}</small></span>
        </button>`);
      btn.disabled = hc.busy;
      btn.onclick = () => grade(key);
      panel.append(btn);
    }

    const noteField = el(`<div class="field" style="margin-top:14px">
      <label>What did you see? <span class="muted">— the homeowner reads this</span></label>
      <textarea rows="3" placeholder="e.g. Caulk at the tub is cracked and pulling away on the wet wall.">${esc(hc.note)}</textarea>
    </div>`);
    const ta = noteField.querySelector('textarea');
    ta.oninput = (e) => { hc.note = e.target.value; };
    withDictation(ta);
    panel.append(noteField);
    // Tapping a bucket saves the note with it. Once graded, a changed note
    // needs its own button — saving on blur would race the bucket tap that
    // caused the blur, and the tap would be the one dropped.
    if (f) {
      const keep = el(`<button class="btn" style="margin:-6px 0 14px">${hc.busy ? 'Saving…' : 'Save note'}</button>`);
      keep.disabled = hc.busy;
      keep.onclick = () => grade(f.bucket);
      panel.append(keep);
    }

    if (f) {
      panel.append(el('<div class="section-label" style="margin-top:6px">Photos</div>'));
      const strip = el('<div class="hhc-photos"></div>');
      for (const p of f.photos || []) {
        const s = el(`<div class="hhc-photo"><img src="${esc(photoSrc(p))}" alt="" /><button>Remove</button></div>`);
        s.querySelector('button').onclick = () => run(async () => {
          hc.data = await api(`/home-checks/${check().id}/findings/${f.id}/photos/${p.id}`, { method: 'DELETE' });
        }, { quiet: true });
        strip.append(s);
      }
      panel.append(strip);
      const input = el('<input type="file" accept="image/*" capture="environment" style="display:none" />');
      const add = el(`<button class="photo-btn">${hc.busy ? 'Saving…' : (f.photos?.length ? 'Add another photo' : 'Take a photo — it makes the finding far more convincing')}</button>`);
      add.disabled = hc.busy;
      add.onclick = () => input.click();
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        let data_url;
        try { data_url = await shrink(file, 1600, 0.75); } catch (e) { hc.err = e.message; render(); return; }
        run(async () => {
          hc.data = await api(`/home-checks/${check().id}/findings/${f.id}/photos`, { method: 'POST', body: { data_url } });
        }, { quiet: true });
      };
      panel.append(add, input);

      const rm = el('<button class="btn" style="margin-top:14px">Remove this finding</button>');
      rm.onclick = () => run(async () => {
        hc.data = await api(`/home-checks/${check().id}/findings/${f.id}`, { method: 'DELETE' });
        hc.sheet = null;
      }, { quiet: true });
      panel.append(rm);
    } else {
      panel.append(el('<div class="muted">Pick a bucket first, then you can add photos.</div>'));
    }

    shade.append(panel);
    return shade;
  }

  // --------------------------------------------------------------- review

  function countGrid(c) {
    const counts = countByBucket(c.findings);
    return el(`<div class="hhc-counts">${BUCKET_ORDER.map((k) => `
      <div><b style="color:${BUCKETS[k].color}">${counts[k]}</b><span>${esc(BUCKETS[k].label)}</span></div>`).join('')}</div>`);
  }

  /** Mr. Handyman: which repairs, and did the homeowner say yes. */
  function referralCard(c) {
    const d = hc.data;
    if (!d.handyman.enabled) return null;
    const repairs = sortFindings(c.findings).filter((f) => isOpportunity(f.bucket));
    if (!repairs.length) return null;
    const name = esc(d.handyman.name);
    const sent = (c.deliveries || []).filter((x) => x.channel === 'referral' && x.status === 'sent');
    const card = el(`<div class="hhc-card">
      <h3>Send repairs to ${name}</h3>
      <p class="muted">Tick what the homeowner would like quoted. ${name} gets their contact details and these items, and calls them to arrange it.</p>
    </div>`);

    for (const f of repairs) {
      const on = f.refer !== false;
      const row = el(`<div class="pick ${on ? 'on' : ''}"><button class="pick-hit" role="checkbox" aria-checked="${on}">
        <span class="tick">${on ? '✓' : ''}</span>
        <span class="pick-what"><span class="name">${esc(f.label)}</span><span class="sub">${esc(BUCKETS[f.bucket].label)}</span></span>
      </button></div>`);
      row.querySelector('button').onclick = () => save('/referral', 'PATCH', { refer: { [f.id]: !on } });
      card.append(row);
    }

    const consent = Boolean(c.referral_consent_at);
    const who = esc(c.customer_name || 'The homeowner');
    const t = el(`<button class="toggle ${consent ? 'on' : ''}" style="margin-top:6px" role="switch" aria-checked="${consent}"><i></i>
      <span>${who} agreed to their name, address, phone, email and these repairs going to ${name}.</span></button>`);
    t.onclick = () => save('/referral', 'PATCH', { consent: !consent });
    card.append(t);

    const blockers = d.referralBlockers || [];
    if (sent.length) {
      card.append(el(`<div class="ok" style="margin-top:12px">Sent to ${name} ${new Date(sent[sent.length - 1].at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.</div>`));
    }
    const go = el(`<button class="btn ${sent.length ? '' : 'primary'}" style="margin-top:12px">${hc.busy ? 'Sending…' : sent.length ? `Send to ${name} again` : `Send to ${name}`}</button>`);
    go.disabled = hc.busy || blockers.length > 0;
    go.onclick = () => run(async () => {
      const out = await api(`/home-checks/${c.id}/referral/send`, { method: 'POST' });
      hc.data = out;
      if (out.ok) hc.flash = `Sent to ${d.handyman.name}.`;
      else hc.err = out.blockers[0];
    });
    card.append(go);
    if (blockers.length && !sent.length) {
      card.append(el(`<div class="muted" style="margin-top:8px">${blockers.map(esc).join('<br>')}</div>`));
    }
    card.append(el(`<div class="muted" style="margin-top:8px">If they would rather decide later, the report link lets them ask ${name} themselves.</div>`));
    return card;
  }

  /**
   * The Mr. Handyman part of the review and sent screens. When Settings keep
   * this report from offering a quote, say so here: the card itself vanishes
   * when the switch is off, and a missing card is easy not to notice.
   */
  function handymanSection(body, c) {
    const gaps = hc.data.quoteGaps || [];
    const ref = referralCard(c);
    if (!ref && !gaps.length) return;
    body.append(el('<div class="section-label">Mr. Handyman</div>'));
    if (gaps.length) {
      body.append(el(`<div class="hhc-warn" role="status">
        <b>The quote offer is not set up</b>
        ${gaps.map((g) => `<p>${esc(g)}</p>`).join('')}
        <p class="muted">Only an admin can change Settings. Let the office know.</p>
      </div>`));
    }
    if (ref) body.append(ref);
  }

  async function previewPdf() {
    try {
      const res = await fetch(`/api/home-checks/${check().id}/report.pdf`, {
        headers: { Authorization: `Bearer ${state.token}` },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The PDF did not open.');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.target = '_blank'; a.rel = 'noopener';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { hc.err = e.message; render(); }
  }

  function reviewScreen() {
    const c = check();
    const d = hc.data;
    const wrap = el('<div></div>');
    wrap.append(top('Review & send', () => save('/reopen', 'POST')));
    const body = el('<div class="wrap"></div>');
    notes(body);

    body.append(countGrid(c));

    const show = el(`<button class="btn primary" style="margin-top:14px">${c.presented_at ? 'Show the homeowner again' : 'Show the homeowner'}</button>`);
    show.onclick = () => {
      hc.presenting = true; render(); window.scrollTo(0, 0);
      if (!c.presented_at) api(`/home-checks/${c.id}/presented`, { method: 'POST' }).then((x) => { hc.data = x; }).catch(() => {});
    };
    body.append(show);
    if (!c.presented_at) body.append(el('<div class="muted" style="text-align:center;margin-top:6px">Turn the phone round and walk them through it before you send.</div>'));

    const repairs = sortFindings(c.findings).filter((f) => isOpportunity(f.bucket));
    if (repairs.length) body.append(el('<div class="section-label">Repairs found</div>'));
    for (const f of repairs) {
      const card = el(`<div class="hhc-card">
        ${chip(f.bucket)}<h3 style="margin-top:6px">${esc(f.label)}</h3>
        ${f.note ? `<p>${esc(f.note)}</p>` : '<p class="muted">No note — the homeowner will only see the heading.</p>'}
      </div>`);
      if (f.photos?.length) {
        const strip = el('<div class="hhc-photos"></div>');
        for (const p of f.photos) strip.append(el(`<div class="hhc-photo"><img src="${esc(photoSrc(p))}" alt="" /></div>`));
        card.append(strip);
      }
      body.append(card);
    }

    handymanSection(body, c);

    // How the visit went — optional, a tap or two.
    body.append(el('<div class="section-label">How did the visit go? <span class="muted">optional</span></div>'));
    const stars = el('<div class="hhc-rating"></div>');
    const current = hc.rating ?? c.satisfaction?.rating;
    for (let n = 1; n <= 5; n++) {
      const b = el(`<button class="${current === n ? 'on' : ''}">${n}</button>`);
      b.onclick = () => { hc.rating = n; save('/satisfaction', 'POST', { rating: n }); };
      stars.append(b);
    }
    body.append(stars);

    body.append(el('<div class="section-label">Send the report</div>'));
    const emailValue = hc.email ?? c.customer_email ?? '';
    const ef = el(`<div class="field"><label>Homeowner's email</label>
      <input type="email" inputmode="email" autocomplete="off" value="${esc(emailValue)}" placeholder="homeowner@example.com" /></div>`);
    body.append(ef);

    // The server's own reasons, with the email one judged against what is in
    // the box right now. Typing does not re-render (that would drop focus), so
    // the banner and button are updated in place.
    const banner = el('<div class="banner"></div>');
    const send = el(`<button class="btn primary">${hc.busy ? 'Sending…' : 'Email the report'}</button>`);
    const refresh = () => {
      const typed = hc.email != null;
      const blockers = (d.sendBlockers || []).filter((b) => !(typed && /homeowner email|valid email/i.test(b)));
      if (typed && !isEmail(hc.email.trim())) blockers.unshift('That email address does not look right.');
      banner.innerHTML = blockers.map(esc).join('<br>');
      banner.style.display = blockers.length ? '' : 'none';
      send.disabled = hc.busy || blockers.length > 0;
    };
    ef.querySelector('input').oninput = (e) => { hc.email = e.target.value; refresh(); };
    refresh();
    body.append(banner);
    send.onclick = () => run(async () => {
      const out = await api(`/home-checks/${c.id}/send`, { method: 'POST', body: { email: hc.email == null ? undefined : hc.email.trim() } });
      hc.data = out; hc.email = null;
      if (out.ok) hc.flash = `Report sent to ${out.check.customer_email}.`;
      else hc.err = out.blockers[0];
    });
    body.append(send);

    const pdf = el('<button class="btn" style="margin-top:10px">Preview the PDF</button>');
    pdf.onclick = previewPdf;
    body.append(pdf);
    const edit = el('<button class="btn" style="margin-top:10px">Back to the walkthrough</button>');
    edit.onclick = () => save('/reopen', 'POST');
    body.append(edit);

    wrap.append(body);
    if (hc.presenting) wrap.append(presentScreen(c));
    return wrap;
  }

  // -------------------------------------------------------------- present

  /**
   * What the homeowner sees when the phone is turned round. Not the review
   * screen with bits hidden: none of our state, big type, safety first.
   */
  function presentScreen(c) {
    const all = sortFindings(c.findings);
    const repairs = all.filter((f) => isOpportunity(f.bucket));
    const fine = all.filter((f) => !isOpportunity(f.bucket));
    const v = el(`<div class="hhc-present"><div class="wrap">
      <div class="hhc-hero">
        <small>${esc(c.customer_name || 'Your home')}</small>
        <h1>Here's what we found</h1>
        <p>A quick look at how your home is holding up.</p>
      </div>
    </div></div>`);
    const w = v.querySelector('.wrap');
    if (!repairs.length) {
      w.append(el(`<div class="ok" style="font-size:17px;text-align:center;padding:24px">
        <b>Everything looks good.</b><br>We looked at ${all.length} area${all.length === 1 ? '' : 's'} and nothing needs attention right now.</div>`));
    }
    for (const f of repairs) {
      const b = BUCKETS[f.bucket];
      const card = el(`<div class="hhc-show" style="border-color:${b.color}">
        <div class="band" style="background:${b.color};color:${b.onColor}">${esc(b.label)}</div>
        <div class="in"><h2>${esc(f.label)}</h2>${f.note ? `<p>${esc(f.note)}</p>` : ''}</div>
      </div>`);
      const p = f.photos?.[0];
      if (p) card.querySelector('.in').append(el(`<img src="${esc(photoSrc(p))}" alt="" />`));
      w.append(card);
    }
    if (fine.length) {
      w.append(el(`<div class="hhc-card"><h3>Also checked</h3><ul class="hhc-fine">${fine.map((f) =>
        `<li><i style="background:${BUCKETS[f.bucket].color}"></i>${esc(f.label)} <span class="muted">${esc(BUCKETS[f.bucket].label)}</span></li>`).join('')}</ul></div>`));
    }
    if (repairs.length && hc.data.handyman.enabled) {
      w.append(el(`<div class="note" style="font-size:16px">Want help with any of these? ${esc(hc.data.handyman.name)} can quote the repairs for you.</div>`));
    }
    w.append(el('<p class="muted" style="text-align:center">You\'ll get this report by email, with the photos.</p>'));
    const foot = el('<div class="foot"></div>');
    const done = el('<button class="btn">Done showing</button>');
    done.onclick = () => { hc.presenting = false; render(); };
    foot.append(done);
    w.append(foot);
    return v;
  }

  // ----------------------------------------------------------------- sent

  function sentScreen() {
    const c = check();
    const wrap = el('<div></div>');
    wrap.append(top('Report sent', start));
    const body = el('<div class="wrap"></div>');
    notes(body);
    body.append(el(`<div class="hhc-card" style="text-align:center">
      <div style="font-size:40px;line-height:1">✓</div>
      <h3>Report sent</h3>
      <p class="muted">${esc(c.customer_email || '')}${c.sent_at ? ` · ${esc(new Date(c.sent_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}` : ''}</p>
    </div>`));

    handymanSection(body, c);

    const asked = c.quote_requests || [];
    if (asked.length) {
      body.append(el(`<div class="note">${esc(c.customer_name || 'The homeowner')} asked for a quote from their report link ${asked.length === 1 ? 'once' : `${asked.length} times`}.</div>`));
    }

    const last = lastReportDelivery(c);
    if (last?.status === 'failed') {
      body.append(el(`<div class="banner">The last email to ${esc(last.target || 'the homeowner')} did not go${last.detail ? `: ${esc(last.detail)}` : '.'}</div>`));
    }

    const again = el(`<button class="btn" style="margin-top:14px">${hc.busy ? 'Sending…' : `Send again to ${esc(c.customer_email || 'the homeowner')}`}</button>`);
    again.disabled = hc.busy;
    again.onclick = () => run(async () => {
      const out = await api(`/home-checks/${c.id}/send`, { method: 'POST', body: { force: true } });
      hc.data = out;
      if (out.ok) hc.flash = 'Sent again.'; else hc.err = out.blockers[0];
    });
    // Reopening takes the homeowner's link to "being updated" until it is
    // sent again, so it takes a second tap that says so.
    const edit = el(`<button class="btn ${hc.reopenArmed ? 'danger' : ''}" style="margin-top:10px">${hc.reopenArmed ? 'Tap again to reopen' : 'Edit the report'}</button>`);
    edit.onclick = () => {
      if (!hc.reopenArmed) { hc.reopenArmed = true; render(); return; }
      hc.reopenArmed = false;
      save('/reopen', 'POST');
    };
    const next = el('<button class="btn primary" style="margin-top:10px">Start another</button>');
    next.onclick = start;
    body.append(again, edit);
    if (hc.reopenArmed) {
      body.append(el(`<div class="muted" style="margin-top:6px">Until you send it again, ${esc(c.customer_name || 'the homeowner')}'s report link will say it is being updated. Change the email address on the review screen if the report should go somewhere else.</div>`));
    }
    body.append(next);
    wrap.append(body);
    return wrap;
  }

  // --------------------------------------------------------------- screen

  function screen() {
    if (!state.route.id) return startScreen();
    if (!hc.data) {
      const wrap = el('<div></div>');
      wrap.append(top('Home Health Check', start));
      wrap.append(el(`<div class="wrap">${hc.err ? `<div class="banner">${esc(hc.err)}</div>` : '<div class="empty">Opening…</div>'}</div>`));
      return wrap;
    }
    const status = check().status;
    if (status === 'sent') return sentScreen();
    if (status === 'completed') return reviewScreen();
    return walkScreen();
  }

  return { homeTile, screen, start, open };
}
